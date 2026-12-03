using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;

class Program {
    static void Main() {
        string outDir = Path.GetFullPath(@"apps\desktop\resources");
        if (!Directory.Exists(outDir)) Directory.CreateDirectory(outDir);
        string icoPath = Path.Combine(outDir, "CodeSync.ico");

        int[] sizes = new int[] { 16, 32, 48, 64, 128, 256 };
        byte[][] pngBytes = new byte[sizes.Length][];

        for (int i = 0; i < sizes.Length; i++) {
            int sz = sizes[i];
            using (Bitmap bmp = new Bitmap(sz, sz, PixelFormat.Format32bppArgb))
            using (Graphics g = Graphics.FromImage(bmp)) {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.Clear(Color.Transparent);

                // Rounded Squircle Background
                float pad = sz * 0.05f;
                float w = sz - pad * 2;
                float r = sz * 0.22f;
                using (GraphicsPath path = GetRoundedRect(pad, pad, w, w, r)) {
                    using (LinearGradientBrush bgBrush = new LinearGradientBrush(
                        new PointF(0, 0), new PointF(sz, sz),
                        Color.FromArgb(255, 11, 17, 30), // Dark Navy #0b111e
                        Color.FromArgb(255, 15, 23, 42)))  // Slate Navy #0f172a
                    {
                        g.FillPath(bgBrush, path);
                    }
                    using (Pen borderPen = new Pen(Color.FromArgb(120, 56, 189, 248), Math.Max(1f, sz * 0.035f))) {
                        g.DrawPath(borderPen, path);
                    }
                }

                // Brand Mark: Two Interlocking Sync Arcs with Arrows (Cyan to Violet)
                float cx = sz / 2f;
                float cy = sz / 2f;
                float radius = sz * 0.28f;
                float stroke = Math.Max(1.5f, sz * 0.09f);

                using (Pen cyanPen = new Pen(Color.FromArgb(255, 56, 189, 248), stroke)) {
                    cyanPen.StartCap = LineCap.Round;
                    cyanPen.EndCap = LineCap.Round;
                    g.DrawArc(cyanPen, cx - radius, cy - radius, radius * 2, radius * 2, 210, 120);
                }

                using (Pen indigoPen = new Pen(Color.FromArgb(255, 129, 140, 248), stroke)) {
                    indigoPen.StartCap = LineCap.Round;
                    indigoPen.EndCap = LineCap.Round;
                    g.DrawArc(indigoPen, cx - radius, cy - radius, radius * 2, radius * 2, 30, 120);
                }

                // Center Lightning Bolt / Core Dot
                float dotR = Math.Max(1.5f, sz * 0.08f);
                using (SolidBrush dotBrush = new SolidBrush(Color.FromArgb(255, 52, 211, 153))) {
                    g.FillEllipse(dotBrush, cx - dotR, cy - dotR, dotR * 2, dotR * 2);
                }

                using (MemoryStream ms = new MemoryStream()) {
                    bmp.Save(ms, ImageFormat.Png);
                    pngBytes[i] = ms.ToArray();
                }
            }
        }

        // Write multi-resolution ICO file
        using (FileStream fs = new FileStream(icoPath, FileMode.Create))
        using (BinaryWriter bw = new BinaryWriter(fs)) {
            // Header
            bw.Write((ushort)0); // reserved
            bw.Write((ushort)1); // icon type
            bw.Write((ushort)sizes.Length); // number of images

            int offset = 6 + (16 * sizes.Length);
            for (int i = 0; i < sizes.Length; i++) {
                int sz = sizes[i];
                bw.Write((byte)(sz >= 256 ? 0 : sz)); // width
                bw.Write((byte)(sz >= 256 ? 0 : sz)); // height
                bw.Write((byte)0); // color palette
                bw.Write((byte)0); // reserved
                bw.Write((ushort)1); // planes
                bw.Write((ushort)32); // bpp
                bw.Write((uint)pngBytes[i].Length); // size
                bw.Write((uint)offset); // offset
                offset += pngBytes[i].Length;
            }

            // Image payloads
            for (int i = 0; i < sizes.Length; i++) {
                bw.Write(pngBytes[i]);
            }
        }

        Console.WriteLine("Generated multi-resolution ICO: " + icoPath);
    }

    static GraphicsPath GetRoundedRect(float x, float y, float width, float height, float radius) {
        GraphicsPath path = new GraphicsPath();
        float d = radius * 2;
        path.AddArc(x, y, d, d, 180, 90);
        path.AddArc(x + width - d, y, d, d, 270, 90);
        path.AddArc(x + width - d, y + height - d, d, d, 0, 90);
        path.AddArc(x, y + height - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }
}
