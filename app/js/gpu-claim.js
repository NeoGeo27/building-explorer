// Ask for the discrete GPU before any other WebGL context is created. Browsers honor this only as a hint;
// on hybrid laptops Windows may still assign the integrated GPU unless the browser exe is set to High
// performance in Settings › System › Display › Graphics.
const attrs = {
  powerPreference: 'high-performance',
  preferLowPower: false,
  alpha: true,
  antialias: false,
};
const canvas = document.createElement('canvas');
canvas.id = 'view';
const gl =
  canvas.getContext('webgl2', attrs) ||
  canvas.getContext('webgl', attrs) ||
  canvas.getContext('experimental-webgl', attrs);
if (gl) globalThis.__gpuCanvas = canvas;