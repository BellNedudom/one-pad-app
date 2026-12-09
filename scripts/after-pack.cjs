// Runs after electron-builder copies Electron, before the installer is made.
// Removes graphics parts OnePad never uses, to make the app smaller:
//   - dxcompiler.dll / dxil.dll: shader compiler for WebGPU (OnePad draws no 3D)
//   - vk_swiftshader* / vulkan-1.dll: software Vulkan fallback for WebGL/WebGPU
// Normal page drawing (Direct3D 11 via ANGLE + d3dcompiler_47.dll) is untouched.
const fs = require('fs')
const path = require('path')

const UNUSED = ['dxcompiler.dll', 'dxil.dll', 'vk_swiftshader.dll', 'vk_swiftshader_icd.json', 'vulkan-1.dll']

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
  console.log(`  • afterPack: removed unused graphics files (${(saved / 1048576).toFixed(1)} MB)`)
}
