// Runs after electron-builder copies Electron, before the installer is made.
// Removes graphics parts OnePad never uses, to make the app smaller:
//   - dxcompiler.dll / dxil.dll: shader compiler for WebGPU (OnePad draws no 3D)
//   - vk_swiftshader* / vulkan-1.dll: software Vulkan fallback for WebGL/WebGPU
//   - d3dcompiler_47.dll: part of Windows 10 and 11 itself, which is used instead of this copy
// Normal page drawing (Direct3D 11 via ANGLE) is untouched.
// The licence texts of Chromium have to stay, but are stored compressed (.gz).
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')

const UNUSED = ['dxcompiler.dll', 'dxil.dll', 'vk_swiftshader.dll', 'vk_swiftshader_icd.json', 'vulkan-1.dll', 'd3dcompiler_47.dll']

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return
  let saved = 0
  for (const name of UNUSED) {
    const file = path.join(context.appOutDir, name)
    if (fs.existsSync(file)) {
      saved += fs.statSync(file).size
      fs.rmSync(file)
    }
  }
  const licences = path.join(context.appOutDir, 'LICENSES.chromium.html')
  if (fs.existsSync(licences)) {
    const packed = zlib.gzipSync(fs.readFileSync(licences), { level: 9 })
    saved += fs.statSync(licences).size - packed.length
    fs.writeFileSync(`${licences}.gz`, packed)
    fs.rmSync(licences)
  }
  console.log(`  • afterPack: removed unused files (${(saved / 1048576).toFixed(1)} MB)`)
}
