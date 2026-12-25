// Packs the street models (Draco), once after every rebuild: they are far smaller afterwards.
//   npm i --no-save @gltf-transform/core @gltf-transform/extensions draco3dgltf
//   node scripts/blender/street/compress.mjs public/models/street/people.glb public/models/street/vehicles.glb
import { NodeIO } from "@gltf-transform/core";
import { KHRDracoMeshCompression } from "@gltf-transform/extensions";
import draco from "draco3dgltf";
import { statSync } from "node:fs";

const io = new NodeIO()
  .registerExtensions([KHRDracoMeshCompression])
  .registerDependencies({ "draco3d.encoder": await draco.createEncoderModule(), "draco3d.decoder": await draco.createDecoderModule() });
for (const file of process.argv.slice(2)) {
  const before = statSync(file).size;
  const doc = await io.read(file);
  if (doc.getRoot().listExtensionsUsed().length) {
    console.log(`${file}: packed already`);
    continue;
  }
  doc.createExtension(KHRDracoMeshCompression).setRequired(true).setEncoderOptions({
    method: KHRDracoMeshCompression.EncoderMethod.EDGEBREAKER,
    encodeSpeed: 4,
    decodeSpeed: 4,
    quantizationBits: { POSITION: 14, NORMAL: 10, TEX_COORD: 12, COLOR: 10, GENERIC: 12 },
  });
  await io.write(file, doc);
  console.log(`${file}: ${before} -> ${statSync(file).size} bytes`);
}
