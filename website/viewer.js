const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
const MODEL = new URL('./assets/passform-v2.nrmesh', import.meta.url);

async function getMeshData() {
  const response = await fetch(MODEL);
  if (!response.ok) throw new Error('Das V2-Modell konnte nicht geladen werden.');
  return response.arrayBuffer();
}

// The binary stores the assembled V2 bottom, lid and carrier in that order.
function cadMeshes(T, data) {
  const view = new DataView(data);
  if (view.getUint32(0, false) !== 0x4e525632) throw new Error('Ungültiges V2-Modell.');
  let offset = 4;
  return Array.from({length: 3}, () => {
    const vertices = view.getUint32(offset, true);
    const indices = view.getUint32(offset + 4, true);
    offset += 8;
    const positions = new Float32Array(data, offset, vertices * 3);
    offset += positions.byteLength;
    const faces = new Uint16Array(data, offset, indices);
    offset += faces.byteLength;
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.BufferAttribute(positions, 3));
    geometry.setIndex(new T.BufferAttribute(faces, 1));
    geometry.computeVertexNormals();
    return geometry;
  });
}

function weave(T) {
  const patch = document.createElement('canvas');
  patch.width = patch.height = 128;
  const g = patch.getContext('2d');
  g.fillStyle = '#bcbcbc';
  g.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 6) {
    g.fillStyle = (y / 6) % 2 ? '#a8a8a8' : '#d1d1d1';
    g.fillRect(0, y, 128, 2);
  }
  g.fillStyle = '#16161628';
  for (let x = 0; x < 128; x += 6) g.fillRect(x, 0, 2, 128);
  const texture = new T.CanvasTexture(patch);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.repeat.set(3.2, 1.6);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

function bandGeometry(T, length) {
  const radius = 4.2;
  const geometry = new T.BoxGeometry(length, .18, 1.98, 36, 1, 8);
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const distance = p.getX(i) + length / 2;
    const height = p.getY(i);
    const tip = Math.max(0, (distance - length + .38) / .38);
    const z = p.getZ(i) * (1 - .22 * tip * tip);
    const angle = distance / radius;
    p.setXYZ(i, (radius + height) * Math.sin(angle), (radius + height) * Math.cos(angle) - radius, z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function tracker(T, meshes) {
  const group = new T.Group();
  group.position.y = -.68;
  const material = options => new T.MeshStandardMaterial(options);
  const shell = material({color: '#252a32', roughness: .61, metalness: .09, flatShading: true});
  const lid = material({color: '#30353e', roughness: .65, metalness: .1, flatShading: true});
  const nylon = material({color: '#353940', roughness: .97, map: weave(T)});
  const metal = material({color: '#939fa9', roughness: .37, metalness: .58});
  const dark = material({color: '#10151a', roughness: .7});
  function add(geometry, appearance, x, y, z, parent = group) {
    const item = new T.Mesh(geometry, appearance);
    item.position.set(x, y, z);
    parent.add(item);
    return item;
  }
  add(meshes[0], shell, 0, 0, 0);
  add(meshes[1], lid, 0, 0, 0);
  add(meshes[2], shell, 0, 0, 0);

  const usbShape = new T.Shape();
  usbShape.moveTo(-.25,-.195);
  usbShape.lineTo(.25,-.195);
  usbShape.quadraticCurveTo(.44,-.195,.44,0);
  usbShape.quadraticCurveTo(.44,.195,.25,.195);
  usbShape.lineTo(-.25,.195);
  usbShape.quadraticCurveTo(-.44,.195,-.44,0);
  usbShape.quadraticCurveTo(-.44,-.195,-.25,-.195);
  const socketFront = new T.ShapeGeometry(usbShape);
  add(socketFront, metal, -1.155,.466,1.551);
  const usbCavity = add(socketFront.clone(), dark, -1.155,.466,1.553);
  usbCavity.scale.set(.84,.72,1);
  add(new T.BoxGeometry(.54,.048,.03), metal, -1.155,.466,1.554);
  add(new T.BoxGeometry(.33,.081,.56), dark, .87,.0895,0);
  add(new T.BoxGeometry(.14,.004,.12), material({color:'#694748',roughness:.45}), .87,.0475,.065);

  for (const sign of [-1,1]) {
    const length = sign > 0 ? 2.4 : 3.9;
    const strap = new T.Group();
    strap.position.set(sign * 3.12,.345,0);
    strap.rotation.y = sign < 0 ? Math.PI : 0;
    group.add(strap);
    add(bandGeometry(T,length), nylon, 0,0,0,strap);
    add(new T.CylinderGeometry(.174,.174,1.98,24).rotateX(Math.PI/2), nylon, 0,0,0,strap);
    add(new T.CylinderGeometry(.04,.04,2.24,16).rotateX(Math.PI/2), metal, 0,0,0,strap);
    if (sign > 0) {
      const angle = length / 4.2;
      const buckle = new T.Group();
      buckle.position.set(4.2*Math.sin(angle),4.2*Math.cos(angle)-4.2,0);
      buckle.rotation.z = -angle;
      strap.add(buckle);
      for (const z of [-1,1]) add(new T.BoxGeometry(.36,.14,.12), dark, .08,0,z,buckle);
      for (const x of [-.11,.25]) add(new T.BoxGeometry(.12,.14,2.08), dark, x,0,0,buckle);
    }
    const screw = new T.CylinderGeometry(.188,.188,.19,32);
    add(screw, metal, sign*2.305,.118,0);
    add(new T.CylinderGeometry(.08,.08,.008,6), dark, sign*2.305,.021,0);
  }
  return group;
}

export async function createViewer(canvas, onUnavailable) {
  const [T, data] = await Promise.all([import(THREE_URL), getMeshData()]);
  const renderer = new T.WebGLRenderer({canvas, alpha: true, antialias: true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.3;
  const scene = new T.Scene();
  const model = tracker(T, cadMeshes(T, data));
  scene.add(model, new T.HemisphereLight('#e5edfc','#2b3b58',2));
  for (const [position, color, strength] of [
    [[3,7,5],'#ffffff',3.3], [[-5,3,-7],'#9edcff',4], [[-3,-4,4],'#c1d9ff',.7],
  ]) {
    const light = new T.DirectionalLight(color, strength);
    light.position.set(...position);
    scene.add(light);
  }

  const camera = new T.PerspectiveCamera(33, 1, .1, 100);
  let azimuth = -.78;
  let elevation = .64;
  let distance = 15;
  let pending = 0;
  let drag;
  let disposed = false;

  function render() {
    pending = 0;
    const horizontal = distance * Math.cos(elevation);
    camera.position.set(horizontal * Math.sin(azimuth),distance * Math.sin(elevation),horizontal * Math.cos(azimuth));
    camera.lookAt(0,-.17,0);
    renderer.render(scene,camera);
  }
  function queue() {
    if (!pending && !disposed) pending = requestAnimationFrame(render);
  }
  function resize() {
    if (disposed || !canvas.clientWidth) return;
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    distance = Math.max(16.5, 16 / camera.aspect);
    camera.updateProjectionMatrix();
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    queue();
  }
  function turn(dx, dy) {
    azimuth += dx;
    elevation = Math.min(1.48,Math.max(-1.48,elevation + dy));
    queue();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  const down = event => {
    drag = {id:event.pointerId,x:event.clientX,y:event.clientY};
    canvas.setPointerCapture(event.pointerId);
  };
  const move = event => {
    if (!drag || drag.id !== event.pointerId) return;
    turn((drag.x-event.clientX)*.013,(event.clientY-drag.y)*.012);
    drag.x = event.clientX;
    drag.y = event.clientY;
  };
  const up = () => { drag = null; };
  const keys = event => {
    const motion = {ArrowLeft:[-.16,0],ArrowRight:[.16,0],ArrowDown:[0,-.16],ArrowUp:[0,.16]}[event.key];
    if (!motion) return;
    event.preventDefault();
    turn(...motion);
  };
  const listeners = {pointerdown:down,pointermove:move,pointerup:up,pointercancel:up,lostpointercapture:up,keydown:keys};
  for (const [event, fn] of Object.entries(listeners)) canvas.addEventListener(event,fn);
  canvas.addEventListener('webglcontextlost', () => {
    disposed = true;
    cancelAnimationFrame(pending);
    observer.disconnect();
    for (const [event, fn] of Object.entries(listeners)) canvas.removeEventListener(event,fn);
    renderer.dispose();
    onUnavailable();
  }, {once:true});
  return {resize};
}
