import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  compressDelta,
  decompressDelta,
  compressPatch,
  decompressPatch,
} from '../src/compression.js';

test('Delta Compression - Small payload uses identity fallback', () => {
  const tinyInput = 'hello';
  const result = compressDelta(tinyInput);
  assert.equal(result.algorithm, 'identity');
  assert.equal(result.originalBytes, result.compressedBytes);
  assert.equal(result.ratio, 1.0);

  const decompressed = decompressDelta(result.data, result.algorithm);
  assert.equal(Buffer.from(decompressed).toString('utf-8'), tinyInput);
});

test('Delta Compression - Larger payloads achieve compression and perfect roundtrip', () => {
  const largeSource = `
    import { useState, useEffect } from 'react';
    export function UserDashboard({ user, stats }) {
      const [activeTab, setActiveTab] = useState('overview');
      useEffect(() => {
        console.log('Mounting component for user:', user.id);
        return () => console.log('Unmounting component');
      }, [user.id]);
      return (
        <div className="container mx-auto p-6">
          <header className="flex justify-between items-center mb-8">
            <h1 className="text-2xl font-bold">Welcome back, {user.name}</h1>
          </header>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {stats.map(s => <div key={s.id} className="p-4 border">{s.label}: {s.value}</div>)}
          </div>
        </div>
      );
    }
  `.repeat(10);

  const result = compressDelta(largeSource);
  assert.equal(result.algorithm, 'deflate');
  assert.ok(result.compressedBytes < result.originalBytes, 'Compressed size must be smaller');
  assert.ok(result.ratio < 0.5, 'Repetitive code should compress over 50%');

  const decompressed = decompressDelta(result.data, result.algorithm);
  assert.equal(Buffer.from(decompressed).toString('utf-8'), largeSource);
});

test('Patch Compression - Base64 wire format and restoration', () => {
  const diffPatch = `
--- a/src/index.ts
+++ b/src/index.ts
@@ -1,5 +1,8 @@
-const version = "1.0.0";
+const version = "1.2.0";
+export function initialize() {
+  console.log("Started CodeSync Delta Engine");
+}
  `.repeat(5);

  const { compressedBase64, originalSize, compressedSize } = compressPatch(diffPatch);
  assert.ok(compressedBase64.length > 0);
  assert.ok(compressedSize < originalSize);

  const restored = decompressPatch(compressedBase64, 'deflate');
  assert.equal(restored, diffPatch);
});
