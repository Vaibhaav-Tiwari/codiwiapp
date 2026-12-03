import Cocoa

final class CodiwiApp: NSObject, NSApplicationDelegate {
    private let daemon = Process()
    private let input = Pipe()
    private let output = Pipe()
    private var endpoint: URL?
    private var pendingLinks: [URL] = []
    private var outputBuffer = ""
    private var quitting = false
    private var forwarding = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menuBar = NSMenu()
        let item = NSMenuItem()
        let menu = NSMenu()
        let open = menu.addItem(withTitle: "Open Codiwi", action: #selector(openCodiwi), keyEquivalent: "o")
        open.target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit Codiwi", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        item.submenu = menu
        menuBar.addItem(item)
        NSApp.mainMenu = menuBar

        guard let executable = Bundle.main.executableURL, let resources = Bundle.main.resourceURL else {
            startupError()
            return
        }
        let node = executable.deletingLastPathComponent().appendingPathComponent("node")
        let payload = resources.appendingPathComponent("app", isDirectory: true)
        let entry = payload.appendingPathComponent("dist/src/bin/desktop.js")
        guard FileManager.default.isExecutableFile(atPath: node.path), FileManager.default.fileExists(atPath: entry.path) else {
            startupError()
            return
        }

        daemon.executableURL = node
        daemon.arguments = [entry.path]
        daemon.currentDirectoryURL = payload
        var environment = ProcessInfo.processInfo.environment
        environment["CODIWI_DESKTOP_PORT"] = "0"
        environment["CODIWI_APP_EXE"] = executable.path
        daemon.environment = environment
        daemon.standardInput = input
        daemon.standardOutput = output
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let bytes = handle.availableData
            if bytes.isEmpty {
                handle.readabilityHandler = nil
                return
            }
            DispatchQueue.main.async { self?.readOutput(bytes) }
        }
        daemon.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async {
                guard let self = self, !self.quitting else { return }
                self.startupError()
            }
        }
        do { try daemon.run() } catch { startupError() }
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        pendingLinks.append(contentsOf: urls.filter { ["codiwi", "codesync"].contains($0.scheme?.lowercased() ?? "") })
        forwardNextLink()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        openCodiwi()
        return false
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard daemon.isRunning else { return .terminateNow }
        quitting = true
        input.fileHandleForWriting.closeFile()
        let deadline = Date().addingTimeInterval(5)
        func finish() {
            guard daemon.isRunning, Date() < deadline else {
                if daemon.isRunning { daemon.terminate() }
                sender.reply(toApplicationShouldTerminate: true)
                return
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { finish() }
        }
        DispatchQueue.main.async { finish() }
        return .terminateLater
    }

    @objc private func openCodiwi() {
        if let endpoint = endpoint { NSWorkspace.shared.open(endpoint) }
    }

    private func readOutput(_ bytes: Data) {
        guard endpoint == nil else { return }
        outputBuffer += String(decoding: bytes, as: UTF8.self)
        let lines = outputBuffer.split(separator: "\n", omittingEmptySubsequences: false)
        outputBuffer = String(lines.last ?? "")
        let prefix = "CodeSync Desktop running successfully on http://127.0.0.1:"
        for line in lines.dropLast() where line.hasPrefix(prefix) {
            if let port = UInt16(line.dropFirst(prefix.count)), port > 0 {
                endpoint = URL(string: "http://127.0.0.1:\(port)")
                print("Codiwi listening on http://127.0.0.1:\(port)")
                fflush(stdout)
                if pendingLinks.isEmpty { openCodiwi() } else { forwardNextLink() }
                return
            }
        }
    }

    private func forwardNextLink() {
        guard let endpoint = endpoint, !forwarding, !pendingLinks.isEmpty else { return }
        forwarding = true
        let link = pendingLinks.removeFirst()
        var request = URLRequest(url: endpoint.appendingPathComponent("api").appendingPathComponent("protocol-handler"), timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONEncoder().encode(["url": link.absoluteString])
        URLSession.shared.dataTask(with: request) { [weak self] _, _, _ in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.forwarding = false
                if self.pendingLinks.isEmpty { self.openCodiwi() } else { self.forwardNextLink() }
            }
        }.resume()
    }

    private func startupError() {
        let alert = NSAlert()
        alert.messageText = "Codiwi could not start"
        alert.informativeText = "Download and reinstall Codiwi from codiwi.com."
        alert.runModal()
        NSApp.terminate(nil)
    }
}

let application = NSApplication.shared
let delegate = CodiwiApp()
application.delegate = delegate
application.setActivationPolicy(.regular)
application.run()
