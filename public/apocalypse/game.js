/* APOCALYPSE ZERO · versión jugable 0.1 (cliente Babylon.js)
   Partida local: sin cuentas ni multijugador todavía (pendientes). */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  const CONFIG_KEY = 'apocalypse-zero:config';

  // ---------- configuración ----------
  function detectQuality() {
    const mem = navigator.deviceMemory || 4;
    const cores = navigator.hardwareConcurrency || 4;
    if (mem <= 3 || cores <= 4) return 'low';
    if (mem <= 4) return 'medium';
    return 'high';
  }
  const config = { quality: detectQuality(), sens: 1 };
  // estado de pantalla: se declara al inicio porque el arranque ya lo consulta
  let state = 'menu';
  let invReturn = 'menu';
  try { Object.assign(config, JSON.parse(localStorage.getItem(CONFIG_KEY) || '{}')); } catch (e) { /* sin almacenamiento */ }
  const saveConfig = () => { try { localStorage.setItem(CONFIG_KEY, JSON.stringify(config)); } catch (e) { /* ignorar */ } };

  // ---------- motor y escena ----------
  const canvas = $('scene');
  const engine = new BABYLON.Engine(canvas, config.quality !== 'low', { stencil: false, preserveDrawingBuffer: false, alpha: true, premultipliedAlpha: false }, true);
  engine.setHardwareScalingLevel({ low: 1.6, medium: 1, high: 1 }[config.quality] || 1);

  const scene = new BABYLON.Scene(engine);
  scene.clearColor = new BABYLON.Color4(0, 0, 0, 0);
  scene.fogMode = BABYLON.Scene.FOGMODE_EXP2;
  scene.fogDensity = config.quality === 'low' ? 0.03 : 0.02;
  scene.fogColor = new BABYLON.Color3(0.03, 0.035, 0.06);

  const hemi = new BABYLON.HemisphericLight('hemi', new BABYLON.Vector3(0, 1, 0), scene);
  hemi.intensity = 0.45;
  hemi.groundColor = new BABYLON.Color3(0.06, 0.06, 0.09);
  const sun = new BABYLON.DirectionalLight('sun', new BABYLON.Vector3(-0.5, -1, -0.35), scene);
  sun.position = new BABYLON.Vector3(60, 90, 40);
  sun.intensity = 0.45;
  // linterna que sigue al personaje (solo en calidad media y alta)
  const torch = new BABYLON.PointLight('torch', new BABYLON.Vector3(0, 2, 0), scene);
  torch.intensity = config.quality === 'low' ? 0 : 0.6;
  torch.range = 16;

  let shadows = null;
  if (config.quality !== 'low') {
    shadows = new BABYLON.ShadowGenerator(config.quality === 'high' ? 1024 : 512, sun);
    shadows.bias = 0.002;
    if (config.quality === 'high') { shadows.usePercentageCloserFiltering = true; shadows.filteringQuality = BABYLON.ShadowGenerator.QUALITY_MEDIUM; }
  }
  const cast = (mesh) => {
    if (shadows) shadows.addShadowCaster(mesh);
    mesh.receiveShadows = true;
    return mesh;
  };

  function pbr(name, rgb, rough, metal) {
    const m = new BABYLON.PBRMaterial(name, scene);
    m.albedoColor = new BABYLON.Color3(rgb[0], rgb[1], rgb[2]);
    m.roughness = rough;
    m.metallic = metal || 0;
    m.maxSimultaneousLights = 6;
    return m;
  }
  const M = {
    ground: pbr('ground', [0.09, 0.09, 0.09], 0.98),
    road: pbr('road', [0.05, 0.05, 0.055], 0.9),
    concrete: pbr('concrete', [0.32, 0.31, 0.3], 0.85),
    brick: pbr('brick', [0.22, 0.16, 0.14], 0.9),
    car: pbr('car', [0.18, 0.14, 0.14], 0.5, 0.3),
    bark: pbr('bark', [0.14, 0.1, 0.07], 0.95),
    leaves: pbr('leaves', [0.07, 0.12, 0.07], 0.9),
    skin: pbr('skin', [0.55, 0.5, 0.45], 0.6),
    cloth: pbr('cloth', [0.16, 0.16, 0.18], 0.8),
    pants: pbr('pants', [0.1, 0.1, 0.12], 0.85),
    wood: pbr('wood', [0.35, 0.25, 0.15], 0.7),
    pickup: pbr('pickup', [0.8, 0.8, 0.8], 0.35, 0.2),
  };
  M.pickup.emissiveColor = new BABYLON.Color3(0.25, 0.25, 0.25);
  const RED = new BABYLON.Color3(0.5, 0, 0);
  const NONE = new BABYLON.Color3(0, 0, 0);

  // Generador determinista: el mapa es igual en todos los dispositivos.
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const rr = (a, b) => a + rnd() * (b - a);

  // ---------- colisiones (cajas alineadas a los ejes) ----------
  const colliders = [];
  function addCollider(x, z, w, d) {
    colliders.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 });
  }
  function blocked(x, z, r) {
    for (const b of colliders) {
      if (x > b.x0 - r && x < b.x1 + r && z > b.z0 - r && z < b.z1 + r) return true;
    }
    return false;
  }
  function pushOut(x, z, r) {
    for (const b of colliders) {
      const cx = clamp(x, b.x0, b.x1);
      const cz = clamp(z, b.z0, b.z1);
      const dx = x - cx, dz = z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2), k = (r - d) / d;
        x += dx * k; z += dz * k;
      } else {
        // el centro está dentro de la caja: sacarlo por el lado más cercano
        const opts = [[b.x0 - r - x, 0], [b.x1 + r - x, 0], [0, b.z0 - r - z], [0, b.z1 + r - z]];
        let best = opts[0];
        for (const o of opts) if (Math.abs(o[0]) + Math.abs(o[1]) < Math.abs(best[0]) + Math.abs(best[1])) best = o;
        x += best[0]; z += best[1];
      }
    }
    return [x, z];
  }

  // ---------- mundo: suelo, calles, edificios, árboles, restos de coches ----------
  const WORLD = 15800; // ≈31.6 km por lado: ~1000 km² (el mundo se construye por manzanas)
  const BLOCK = 34;

  // ---------- texturas procedurales (solo visuales) ----------
  const groundTex = new BABYLON.DynamicTexture('groundTex', { width: 256, height: 256 }, scene, true);
  {
    const c = groundTex.getContext();
    c.fillStyle = '#2b2a26';
    c.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 900; i++) {
      c.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,0.28)' : 'rgba(96,92,80,0.16)';
      c.fillRect(Math.random() * 256, Math.random() * 256, 2 + Math.random() * 4, 2 + Math.random() * 4);
    }
    groundTex.update();
  }
  groundTex.uScale = groundTex.vScale = (WORLD * 2) / 10;
  M.ground.albedoTexture = groundTex;
  M.ground.albedoColor = new BABYLON.Color3(1, 1, 1);

  // fachada: 2x2 ventanas por tile de 6 m; algunas iluminadas
  const facadeTex = new BABYLON.DynamicTexture('facadeTex', { width: 256, height: 256 }, scene, true);
  {
    const c = facadeTex.getContext();
    c.fillStyle = '#55524d';
    c.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 400; i++) {
      c.fillStyle = 'rgba(0,0,0,' + (Math.random() * 0.2).toFixed(3) + ')';
      c.fillRect(Math.random() * 256, Math.random() * 256, 3, 3);
    }
    // ladrillos: hileras y juntas desfasadas, con algunas piezas más claras u oscuras
    for (let row = 0, r = 0; row < 256; row += 10, r++) {
      c.fillStyle = 'rgba(20,18,16,0.4)';
      c.fillRect(0, row, 256, 1);
      for (let x = (r % 2) * 12; x < 256; x += 24) {
        c.fillStyle = 'rgba(20,18,16,0.35)';
        c.fillRect(x, row, 1, 10);
        if (Math.random() < 0.35) {
          c.fillStyle = Math.random() < 0.5 ? 'rgba(90,40,30,0.18)' : 'rgba(0,0,0,0.12)';
          c.fillRect(x + 2, row + 2, 20, 6);
        }
      }
    }
    facadeTex.update();
  }
  const facadeMats = [];
  function facadeMat(tint) {
    const m = new BABYLON.PBRMaterial('facade' + facadeMats.length, scene);
    m.albedoTexture = facadeTex;
    m.albedoColor = new BABYLON.Color3(tint, tint, tint);
    m.roughness = 0.9;
    m.metallic = 0;
    facadeMats.push(m);
    return m;
  }

  // calles: las rayas blancas van en el sentido de la calle
  function roadTex(name, along) {
    const t = new BABYLON.DynamicTexture(name, { width: 128, height: 128 }, scene, true);
    const c = t.getContext();
    c.fillStyle = '#222327';
    c.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 60; i++) {
      c.fillStyle = 'rgba(0,0,0,0.2)';
      c.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
    }
    c.fillStyle = '#7d7858';
    for (let p = 0; p < 128; p += 32) {
      if (along) c.fillRect(63, p + 6, 2, 14);
      else c.fillRect(p + 6, 63, 14, 2);
    }
    t.update();
    t.uScale = along ? 1 : (WORLD * 2) / 14;
    t.vScale = along ? (WORLD * 2) / 14 : 1;
    return t;
  }
  const roadMatX = new BABYLON.PBRMaterial('roadMatX', scene);
  roadMatX.albedoTexture = roadTex('roadTexX', true);
  roadMatX.albedoColor = new BABYLON.Color3(1, 1, 1);
  roadMatX.roughness = 0.9;
  const roadMatZ = new BABYLON.PBRMaterial('roadMatZ', scene);
  roadMatZ.albedoTexture = roadTex('roadTexZ', false);
  roadMatZ.albedoColor = new BABYLON.Color3(1, 1, 1);
  roadMatZ.roughness = 0.9;
  const ground = BABYLON.MeshBuilder.CreateGround('ground', { width: WORLD * 2, height: WORLD * 2 }, scene);
  ground.material = M.ground;
  ground.receiveShadows = true;

  // calles: centradas en 34·k + 17, anchura 14
  const onRoad = (v) => { const u = (((v - 17) % BLOCK) + BLOCK) % BLOCK; return Math.min(u, BLOCK - u) < 8; };
  // (las calles se crean por manzana, en el sistema de zonas)

  // ---------- barrio abandonado: casas destruidas, tiendas rotas, autos chocados ----------
  const pick = (arr) => arr[(rnd() * arr.length) | 0];
  const voidMat = pbr('void', [0.01, 0.01, 0.012], 1);
  const roofMat = pbr('roof', [0.13, 0.1, 0.09], 0.95);
  const glassDark = pbr('glassDark', [0.05, 0.07, 0.09], 0.12, 0.5);
  const debrisMat = pbr('debris', [0.27, 0.26, 0.24], 0.95);
  const poleMat = pbr('pole', [0.08, 0.08, 0.09], 0.5, 0.6);
  const wreckColors = [[0.12, 0.12, 0.14], [0.32, 0.32, 0.34], [0.3, 0.06, 0.06], [0.45, 0.42, 0.3]];
  const cloths = [[0.2, 0.18, 0.16], [0.3, 0.1, 0.08], [0.16, 0.2, 0.26]];
  const lampHeadMat = new BABYLON.StandardMaterial('lampHead', scene);
  lampHeadMat.emissiveColor = new BABYLON.Color3(1, 0.8, 0.45);
  lampHeadMat.disableLighting = true;
  const signMats = [[1, 0.15, 0.1], [0.1, 0.9, 0.4], [0.2, 0.4, 1], [1, 0.8, 0.2]].map((c, n) => {
    const m = new BABYLON.StandardMaterial('sign' + n, scene);
    m.emissiveColor = new BABYLON.Color3(c[0], c[1], c[2]);
    m.disableLighting = true;
    return m;
  });
  const bloodTex = new BABYLON.DynamicTexture('bloodTex', { width: 128, height: 128 }, scene, true);
  {
    const c = bloodTex.getContext();
    c.clearRect(0, 0, 128, 128);
    for (let i = 0; i < 26; i++) {
      c.fillStyle = 'rgba(' + (70 + ((Math.random() * 30) | 0)) + ',4,4,0.85)';
      c.beginPath();
      c.arc(20 + Math.random() * 88, 20 + Math.random() * 88, 4 + Math.random() * 14, 0, Math.PI * 2);
      c.fill();
    }
    bloodTex.hasAlpha = true;
    bloodTex.update();
  }
  const bloodMatDecal = new BABYLON.StandardMaterial('bloodDecal', scene);
  bloodMatDecal.diffuseTexture = bloodTex;
  bloodMatDecal.useAlphaFromDiffuseTexture = true;
  bloodMatDecal.specularColor = new BABYLON.Color3(0, 0, 0);
  bloodMatDecal.backFaceCulling = false;

  function addBox(name, w, h, d, mat, x, y, z, rx, ry, rz) {
    const m = BABYLON.MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
    m.position.set(x, y, z);
    m.rotation.set(rx || 0, ry || 0, rz || 0);
    m.material = mat;
    return cast(m);
  }
  function facadeBox(w, h, d, x, y, z, tint) {
    const fu = w / 6, fv = h / 6, du = d / 6;
    const faceUV = [
      new BABYLON.Vector4(0, 0, fu, fv), new BABYLON.Vector4(0, 0, fu, fv),
      new BABYLON.Vector4(0, 0, du, fv), new BABYLON.Vector4(0, 0, du, fv),
      new BABYLON.Vector4(0, 0, 1, 1), new BABYLON.Vector4(0, 0, 1, 1),
    ];
    const m = BABYLON.MeshBuilder.CreateBox('bld', { width: w, height: h, depth: d, faceUV }, scene);
    m.position.set(x, y, z);
    m.material = facadeMat(tint);
    return cast(m);
  }
  // ---------- detalles de edificios: marcos, ventanas con profundidad, techos a cuatro aguas ----------
  const winFrameMat = pbr('winFrame', [0.5, 0.47, 0.42], 0.7);
  const winGlassMat = pbr('winGlass', [0.04, 0.07, 0.09], 0.08, 0.6);
  const winLitMat = new BABYLON.StandardMaterial('winLit', scene);
  winLitMat.emissiveColor = new BABYLON.Color3(0.9, 0.65, 0.3);
  winLitMat.disableLighting = true;
  const acMat = pbr('acUnit', [0.22, 0.22, 0.24], 0.6, 0.5);
  const awnMat = pbr('awning', [0.35, 0.08, 0.08], 0.8);
  function boxAt(name, w, h, d, x, y, z) {
    const m = BABYLON.MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
    m.position.set(x, y, z);
    return m;
  }
  // ventanas reales: marco, alféizar y vidrio; algunas rotas (solo marco) o encendidas
  function facadeWindows(w, h, d, x, z, holeChance) {
    const frames = [], glass = [], lit = [];
    const floors = h > 7.2 ? 2 : 1;
    const fh = h / floors;
    const cols = Math.max(2, Math.floor(w / 3));
    for (const sgn of [1, -1]) {
      const zf = z + sgn * (d / 2);
      for (let f = 0; f < floors; f++) {
        const yc = f * fh + fh * 0.55;
        if (yc + 0.9 > h - 0.2 || yc - 0.9 < 0.4) continue;
        for (let c = 0; c < cols; c++) {
          const xc = x - w / 2 + (c + 0.5) * (w / cols);
          frames.push(boxAt('wf', 1.3, 1.7, 0.12, xc, yc, zf + sgn * 0.03));
          frames.push(boxAt('ws', 1.5, 0.1, 0.35, xc, yc - 0.9, zf + sgn * 0.15));
          if (rnd() < holeChance) continue;
          const pane = boxAt('wg', 1.0, 1.4, 0.06, xc, yc, zf + sgn * 0.09);
          (rnd() < 0.2 ? lit : glass).push(pane);
        }
      }
    }
    const mergeInto = (list, mat) => {
      if (list.length === 0) return;
      for (const m of list) m.material = mat;
      const mm = BABYLON.Mesh.MergeMeshes(list, true, true);
      if (mm) { mm.material = mat; cast(mm); }
    };
    mergeInto(frames, winFrameMat);
    mergeInto(glass, winGlassMat);
    mergeInto(lit, winLitMat);
  }
  // techo a cuatro aguas: una pirámide de base rectangular (el padre la escala a w×d)
  function hipRoof(w, rise, d, x, y, z) {
    const root = new BABYLON.TransformNode('hip', scene);
    root.position.set(x, y, z);
    root.scaling.set(w + 0.8, 1, d + 0.8);
    const p = BABYLON.MeshBuilder.CreateCylinder('hipRoof', { height: rise, diameterTop: 0, diameterBottom: Math.SQRT2, tessellation: 4 }, scene);
    p.parent = root;
    p.rotation.y = Math.PI / 4;
    p.position.y = rise / 2;
    p.material = roofMat;
    cast(p);
    return root;
  }
  function addDecal(x, z, s) {
    const p = BABYLON.MeshBuilder.CreatePlane('blood', { size: s || rr(1.2, 3) }, scene);
    p.rotation.x = Math.PI / 2;
    p.rotation.y = rr(0, 3);
    p.position.set(x, 0.04, z);
    p.material = bloodMatDecal;
  }
  const lamps = [];
  function addLamp(x, z) {
    addBox('pole', 0.22, 6, 0.22, poleMat, x, 3, z);
    const head = BABYLON.MeshBuilder.CreateSphere('lampHead', { diameter: 0.6, segments: 6 }, scene);
    head.position.set(x, 6.1, z);
    head.material = lampHeadMat;
    lamps.push({ x, z });
    addCollider(x, z, 0.3, 0.3);
  }

  function buildHouse(x, z) {
    const w = rr(9, 12), d = rr(9, 12), fullH = rr(6.5, 8.5);
    const broken = rnd() < 0.5;
    const h = broken ? fullH * rr(0.45, 0.7) : fullH;
    facadeBox(w, h, d, x, h / 2, z, 0.6 + rnd() * 0.35);
    addCollider(x, z, w, d);
    facadeWindows(w, h, d, x, z, broken ? 0.35 : 0.12);
    const dx = x + rr(-2, 2);
    if (!broken) {
      hipRoof(w, rr(2.2, 3.2), d, x, h, z);
      if (rnd() < 0.5) addBox('chim', 0.8, 2.2, 0.8, roofMat, x + w * 0.25, h + 1.2, z - d * 0.2);
    } else {
      // techo colapsado: una tabla torcida y escombros alrededor
      addBox('plank', w * 0.9, 0.25, d * 0.5, roofMat, x + rr(-1, 1), h + 0.5, z + rr(-1, 1), rr(-0.35, 0.35), 0, rr(-0.3, 0.3));
      for (let n = 0; n < 6; n++) {
        addBox('deb', rr(0.6, 1.6), rr(0.3, 0.8), rr(0.6, 1.4), debrisMat,
          x + rr(-w / 2 - 1.5, w / 2 + 1.5), 0.3, z + rr(-d / 2 - 1.5, d / 2 + 1.5), rr(0, 3), rr(0, 3), rr(0, 3));
      }
    }
    // puerta con marco y escalón; a veces aire acondicionado en el costado
    addBox('dframe', 1.7, 2.5, 0.12, winFrameMat, dx, 1.25, z + d / 2 + 0.02);
    addBox('door', 1.4, 2.4, 0.15, voidMat, dx, 1.2, z + d / 2 + 0.07);
    addBox('step', 2.0, 0.2, 0.7, M.concrete, dx, 0.1, z + d / 2 + 0.4);
    if (rnd() < 0.4) addBox('ac', 0.6, 0.6, 0.9, acMat, x + w / 2 + 0.3, 2.2, z + rr(-2, 2));
    if (rnd() < 0.4) addBox('hole', 2.2, 2.4, 0.2, voidMat, x - w * 0.25, 1.4, z + d / 2 + 0.05);
    if (rnd() < 0.6) addDecal(x + rr(-1, 1), z + d / 2 + 1.5);
  }

  function buildShop(x, z) {
    const w = 20, d = 10, h = 6.5;
    facadeBox(w, h, d, x, h / 2, z, 0.55 + rnd() * 0.3);
    addCollider(x, z, w, d);
    addBox('roofS', w + 0.6, 0.5, d + 0.6, roofMat, x, h + 0.25, z);
    const signMat = pick(signMats);
    addBox('sign', w * 0.7, 1.0, 0.2, rnd() < 0.5 ? signMat : debrisMat, x, h - 0.7, z + d / 2 + 0.12);
    addBox('awn', w * 0.92, 0.15, 1.4, awnMat, x, h - 1.9, z + d / 2 + 0.6, 0.15);
    const front = z + d / 2 + 0.02;
    if (rnd() < 0.6) {
      // escaparate roto: huecos y vidrios en el piso
      addBox('gap1', 6, 3.2, 0.2, voidMat, x - 5, 2, front);
      addBox('gap2', 6, 3.2, 0.2, voidMat, x + 4, 2, front);
      for (let n = 0; n < 10; n++) {
        addBox('shard', rr(0.1, 0.4), 0.02, rr(0.1, 0.3), glassDark, x + rr(-w / 2, w / 2), 0.02, front + rr(0.5, 2.5), rr(0, 3), rr(0, 3), 0);
      }
      for (let n = 0; n < 3; n++) addBox('crate', 1.1, 1.0, 1.1, debrisMat, x + rr(-w / 2, w / 2), 0.5, front + rr(1, 3), rr(0, 3));
      addDecal(x + rr(-3, 3), front + rr(1, 3));
    } else {
      addBox('glass', w * 0.8, 3.2, 0.12, glassDark, x, 2, front);
    }
  }

  function buildRubble(x, z) {
    for (let n = 0; n < 9; n++) {
      addBox('rub', rr(0.8, 2.2), rr(0.3, 1.2), rr(0.8, 2), debrisMat, x + rr(-7, 7), 0.3, z + rr(-7, 7), rr(0, 3), rr(0, 3), rr(0, 3));
    }
  }

  // auto chocado: torcido, sin conductor, a veces con un faro encendido
  function wreck(x, z, yaw) {
    const root = new BABYLON.TransformNode('wreck', scene);
    root.position.set(x, 0, z);
    root.rotation.set(0, yaw, rr(-0.12, 0.12));
    const mat = pbr('wreck-' + ((rnd() * 1000) | 0), pick(wreckColors), 0.5, 0.4);
    part(root, 'wbody', 2.0, 0.8, 4.2, mat, 0, 0.7, 0);
    part(root, 'wcab', 1.8, 0.7, 2.2, glassDark, 0, 1.4, -0.2);
    for (const [wx, wz] of [[-1, -1.4], [1, -1.4], [-1, 1.4], [1, 1.4]]) {
      const wh = BABYLON.MeshBuilder.CreateCylinder('wwheel', { height: 0.4, diameter: 0.8, tessellation: 10 }, scene);
      wh.rotation.z = Math.PI / 2 + rr(-0.3, 0.3);
      wh.parent = root;
      wh.position.set(wx, 0.4, wz);
      wh.material = pbr('tire', [0.04, 0.04, 0.04], 0.9);
    }
    if (rnd() < 0.3) part(root, 'wlamp', 0.3, 0.3, 0.2, lampHeadMat, -0.6, 0.7, 2.12);
    part(root, 'wlamp2', 0.3, 0.3, 0.2, debrisMat, 0.6, 0.7, 2.12);
    addCollider(x, z, yaw ? 4.6 : 2.4, yaw ? 2.4 : 4.6);
    addDecal(x + rr(-2, 2), z + rr(-2, 2), rr(2, 3.5));
  }

  // cadáver tirado en la calle
  function bodyAt(x, z) {
    const ry = rr(0, 3);
    addBox('corpse', 1.7, 0.3, 0.5, pbr('corpse', pick(cloths), 0.9), x, 0.15, z, 0, ry, 0);
    const hd = BABYLON.MeshBuilder.CreateSphere('corpseHead', { diameter: 0.3, segments: 6 }, scene);
    hd.position.set(x + Math.cos(ry) * 1.0, 0.2, z - Math.sin(ry) * 1.0);
    hd.material = M.skin;
    addDecal(x, z, 2.2);
  }

  // ---------- mundo por zonas ----------
  // Cada manzana (34 m) se genera con su propia semilla, así que el mapa es el mismo en todos los dispositivos.
  // Solo existen en memoria las manzanas cercanas al jugador (7×7); las lejanas se descargan.
  const LOAD_R = 3, UNLOAD_R = 4;
  const MAXB = Math.floor(WORLD / BLOCK);
  const blocks = new Map(); // "i,j" -> { i, j, colliders, lamps, cars, meshes, mats, inter, doors }
  const interactables = []; // puntos de la base que se pueden usar (puertas, taquillas, terminal)
  const doorAnims = []; // puertas de la base que se animan
  const BASE_BLOCK = { i: -3, j: 0 };
  let streamCi = null, streamCj = null, pending = [], cityHidden = true;
  const blockSeed = (i, j) => {
    const h = (Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ 0x5bd1e995) >>> 0;
    return (h % 2147483646) + 1;
  };
  // colisiones, faroles y coches globales = los de las manzanas cargadas
  function rebuildGlobals() {
    colliders.length = 0; lamps.length = 0; cars.length = 0; interactables.length = 0; doorAnims.length = 0;
    for (const rec of blocks.values()) {
      for (const c of rec.colliders) colliders.push(c);
      for (const l of rec.lamps) lamps.push(l);
      for (const c of rec.cars) cars.push(c);
      for (const it of rec.inter) interactables.push(it);
      for (const d of rec.doors) doorAnims.push(d);
    }
  }
  // punto libre cerca del jugador (entre minR y maxR metros)
  function nearSpot(minR, maxR) {
    let x = P.x, z = P.z, t = 0;
    do {
      const ang = rr(0, Math.PI * 2), d = rr(minR, maxR);
      x = clamp(P.x + Math.cos(ang) * d, -WORLD, WORLD);
      z = clamp(P.z + Math.sin(ang) * d, -WORLD, WORLD);
      t++;
    } while (blocked(x, z, 1) && t < 30);
    return [x, z];
  }
  function buildBlock(i, j) {
    const cx = i * BLOCK, cz = j * BLOCK;
    const rec = { i, j, colliders: [], lamps: [], cars: [], meshes: [], mats: [] };
    const mb = scene.meshes.length, matb = scene.materials.length;
    const cb = colliders.length, lb = lamps.length, carb = cars.length;
    const ib0 = interactables.length, db0 = doorAnims.length;
    seed = blockSeed(i, j);
    // calles: el tramo este y el norte de la manzana
    const ra = BABYLON.MeshBuilder.CreatePlane('roadX', { width: 14, height: BLOCK + 0.5 }, scene);
    ra.rotation.x = Math.PI / 2; ra.position.set(cx + 17, 0.02, cz); ra.material = roadMatX; ra.receiveShadows = true;
    const rb = BABYLON.MeshBuilder.CreatePlane('roadZ', { width: BLOCK + 0.5, height: 14 }, scene);
    rb.rotation.x = Math.PI / 2; rb.position.set(cx, 0.02, cz + 17); rb.material = roadMatZ; rb.receiveShadows = true;
    // la manzana (0,0) es el punto de inicio: queda libre; (2,0) es el lote de la iglesia
    if (i === BASE_BLOCK.i && j === BASE_BLOCK.j) {
      buildBase(cx, cz);
    } else if (!(i === 0 && j === 0) && !(i === 2 && j === 0)) {
      const r = rnd();
      if (r < 0.5) buildHouse(cx + rr(-2, 2), cz + rr(-2, 2));
      else if (r < 0.78) buildShop(cx + rr(-1.5, 1.5), cz + rr(-1.5, 1.5));
      else buildRubble(cx, cz);
      if (rnd() < 0.5) addLamp(cx + 17 + 6.5, cz + 17 + 6.5);
    }
    // autos chocados, cadáveres y manchas de sangre
    if (rnd() < 0.25) wreck(cx + 17 + rr(-2.5, 2.5), cz + rr(-15, 15), 0);
    else if (rnd() < 0.5) wreck(cx + rr(-15, 15), cz + 17 + rr(-2.5, 2.5), Math.PI / 2);
    if (rnd() < 0.12) bodyAt(cx + rr(-14, 14), cz + rr(-14, 14));
    if (rnd() < 0.25) addDecal(cx + rr(-16, 16), cz + rr(-16, 16));
    // coches en las calles, de tipos distintos
    if (rnd() < 0.03) makeCar(cx + 17, cz + rr(-14, 14), 0, (rnd() * CAR_TYPES.length) | 0);
    if (rnd() < 0.03) makeCar(cx + rr(-14, 14), cz + 17, Math.PI / 2, (rnd() * CAR_TYPES.length) | 0);
    // árboles y arbustos fuera de las calles
    for (let n = 0; n < 2; n++) {
      const x = cx + rr(-17, 17), z = cz + rr(-17, 17);
      if (onRoad(x) || onRoad(z) || Math.hypot(x, z) < 10 || blocked(x, z, 1.5)) continue;
      const trunk = BABYLON.MeshBuilder.CreateCylinder('trunk', { height: 4.5, diameter: 0.45, tessellation: 6 }, scene);
      trunk.position.set(x, 2.25, z); trunk.material = M.bark; cast(trunk);
      const crown = BABYLON.MeshBuilder.CreateSphere('crown', { diameter: rr(3, 4.5), segments: 6 }, scene);
      crown.position.set(x, 5, z); crown.scaling.y = 0.8; crown.material = M.leaves; cast(crown);
      addCollider(x, z, 0.5, 0.5);
    }
    // separar lo que ha creado esta manzana
    rec.colliders = colliders.splice(cb);
    rec.lamps = lamps.splice(lb);
    rec.cars = cars.splice(carb);
    rec.inter = interactables.splice(ib0);
    rec.doors = doorAnims.splice(db0);
    rec.meshes = scene.meshes.slice(mb);
    rec.mats = scene.materials.slice(matb);
    const vis = !cityHidden && !mpMode;
    for (const m of rec.meshes) m.setEnabled(vis);
    for (const c of rec.cars) c.root.setEnabled(vis);
    blocks.set(i + ',' + j, rec);
    return rec;
  }
  function unloadBlock(rec) {
    for (const m of rec.meshes) { try { m.dispose(); } catch (e) { /* ya borrado */ } }
    for (const c of rec.cars) { try { c.root.dispose(); } catch (e) { /* ya borrado */ } }
    for (const d of rec.doors) { if (d.pivot) { try { d.pivot.dispose(); } catch (e) { /* ya borrado */ } } }
    for (const m of rec.mats) {
      try { m.dispose(); } catch (e) { /* ya borrado */ }
      const k = facadeMats.indexOf(m);
      if (k >= 0) facadeMats.splice(k, 1);
    }
    blocks.delete(rec.i + ',' + rec.j);
  }
  function unloadAllBlocks() {
    for (const rec of Array.from(blocks.values())) unloadBlock(rec);
    pending = [];
    streamCi = streamCj = null;
    rebuildGlobals();
  }
  // decide qué manzanas deben existir alrededor del jugador
  function streamUpdate(force) {
    const ci = Math.round(P.x / BLOCK), cj = Math.round(P.z / BLOCK);
    if (!force && ci === streamCi && cj === streamCj) return;
    streamCi = ci; streamCj = cj;
    let changed = false;
    for (const rec of Array.from(blocks.values())) {
      if (Math.max(Math.abs(rec.i - ci), Math.abs(rec.j - cj)) > UNLOAD_R) { unloadBlock(rec); changed = true; }
    }
    pending = [];
    for (let di = -LOAD_R; di <= LOAD_R; di++) {
      for (let dj = -LOAD_R; dj <= LOAD_R; dj++) {
        const i = ci + di, j = cj + dj;
        if (Math.abs(i) > MAXB || Math.abs(j) > MAXB || blocks.has(i + ',' + j)) continue;
        pending.push({ i, j, d: di * di + dj * dj });
      }
    }
    pending.sort((a, b) => a.d - b.d);
    if (changed) rebuildGlobals();
  }
  // construye unas pocas manzanas por cuadro para no congelar el juego
  function streamWork(budget) {
    let n = 0;
    while (pending.length && n < budget) {
      const p = pending.shift();
      if (blocks.has(p.i + ',' + p.j)) continue;
      if (Math.max(Math.abs(p.i - streamCi), Math.abs(p.j - streamCj)) > LOAD_R) continue;
      buildBlock(p.i, p.j);
      n++;
    }
    if (n) rebuildGlobals();
  }
  function streamFull() {
    streamUpdate(true);
    while (pending.length) streamWork(64);
  }
  // ---------- base: garaje, sala de control, dormitorio, puertas y taquillas ----------
  const baseMats = {
    ceil: (() => { const m = new BABYLON.StandardMaterial('baseCeil', scene); m.emissiveColor = new BABYLON.Color3(0.75, 0.72, 0.6); m.disableLighting = true; return m; })(),
    screen: (() => { const m = new BABYLON.StandardMaterial('baseScreen', scene); m.emissiveColor = new BABYLON.Color3(0.2, 0.6, 0.5); m.disableLighting = true; return m; })(),
    camRed: (() => { const m = new BABYLON.StandardMaterial('baseCamRed', scene); m.emissiveColor = new BABYLON.Color3(1, 0.05, 0.05); m.disableLighting = true; return m; })(),
    barrel: pbr('barrel', [0.22, 0.12, 0.07], 0.6, 0.5),
    locker: pbr('locker', [0.18, 0.22, 0.2], 0.6, 0.4),
  };
  function buildBase(cx, cz) {
    const X = (lx) => cx + lx, Z = (lz) => cz + lz, H = 4.2, T = 0.4;
    // muro sólido (lx, lz = centro local; w en X, d en Z)
    const solid = (name, w, h, d, lx, ly, lz) => {
      addBox(name, w, h, d, M.concrete, X(lx), ly, Z(lz));
      addCollider(X(lx), Z(lz), w, d);
    };
    // muros exteriores (la fachada este da a la calle); hueco de la puerta de garaje en z[-2.5, 2.5]
    solid('bw', T, H, 20, -11, H / 2, 0);
    solid('bn1', 12, H, T, -5, H / 2, 10); // hueco de 2 m hacia el anexo en x[1, 3]
    solid('bn2', 6, H, T, 6, H / 2, 10);
    solid('bnh', 2, 1, T, 2, 3.7, 10);
    solid('bs', 20, H, T, -1, H / 2, -10);
    solid('be1', T, H, 7.5, 9, H / 2, -6.25);
    solid('be2', T, H, 3, 9, H / 2, 4);
    solid('be3', T, H, 2.5, 9, H / 2, 8.75);
    solid('bh2', T, 1.8, 2, 9, 3.3, 6.5); // dintel sobre la puerta de personal
    // muros interiores: garaje | resto; sala de control (norte) y dormitorio (sur)
    solid('bi1a', T, H, 8.5, 0, H / 2, -5.75);
    solid('bi1b', T, H, 8.5, 0, H / 2, 5.75);
    solid('bi1h', T, 1, 3, 0, 3.7, 0);
    solid('bi2a', 3, H, T, 1.5, H / 2, 0);
    solid('bi2b', 4, H, T, 7, H / 2, 0);
    solid('bi2h', 2, 1, T, 4, 3.7, 0);
    // techo y luces de techo (emisivas)
    addBox('broof', 20.8, 0.5, 20.8, roofMat, X(-1), H + 0.25, Z(0));
    for (const [lx, lz] of [[-7, -5], [-7, 5], [5, 5], [5, -5]]) addBox('ceil', 1.6, 0.08, 1.6, baseMats.ceil, X(lx), H - 0.12, Z(lz));

    // puerta de personal: gira hacia dentro
    const pivot = new BABYLON.TransformNode('basePivot', scene);
    pivot.position.set(X(9), 0, Z(5.5));
    const pdoor = addBox('basePDoor', 0.2, 2.4, 2.0, M.wood, 0, 1.2, 1);
    pdoor.parent = pivot;
    pdoor.position.set(0, 1.2, 1);
    addCollider(X(9), Z(6.5), 0.4, 2.0);
    const pcol = colliders[colliders.length - 1];
    const pd = { mesh: pdoor, pivot, mode: 'swing', open: false, t: 0, col: pcol, saved: { x0: pcol.x0, x1: pcol.x1, z0: pcol.z0, z1: pcol.z1 } };
    doorAnims.push(pd);
    interactables.push({ kind: 'door', door: pd, x: X(9.6), z: Z(6.5) });

    // puerta de garaje: sube
    const gate = addBox('baseGate', 0.2, 3.4, 5, poleMat, X(9), 1.7, Z(0));
    addCollider(X(9), Z(0), 0.4, 5);
    const gcol = colliders[colliders.length - 1];
    const gd = { mesh: gate, pivot: null, y0: 1.7, mode: 'slide', open: false, t: 0, col: gcol, saved: { x0: gcol.x0, x1: gcol.x1, z0: gcol.z0, z1: gcol.z1 } };
    doorAnims.push(gd);
    interactables.push({ kind: 'door', door: gd, x: X(9.6), z: Z(0) });
    addBox('sgnE', 0.08, 0.6, 4, signMats[0], X(9.12), 3.7, Z(0)); // ENTRADA

    // garaje (oeste): banco de trabajo, estantería, barriles y dos patrullas
    addBox('bench', 2.4, 0.9, 0.8, M.wood, X(-9.5), 0.45, Z(-8));
    addCollider(X(-9.5), Z(-8), 2.4, 0.8);
    addBox('shelf', 0.5, 2.2, 2.2, M.wood, X(-10.6), 1.1, Z(-2));
    addCollider(X(-10.6), Z(-2), 0.5, 2.2);
    for (const [lx, lz] of [[-2.5, -8], [-1.5, -8], [-2.5, -6.8]]) {
      const bar = BABYLON.MeshBuilder.CreateCylinder('barrel', { height: 1, diameter: 0.6, tessellation: 8 }, scene);
      bar.position.set(X(lx), 0.5, Z(lz)); bar.material = baseMats.barrel; cast(bar);
      addCollider(X(lx), Z(lz), 0.6, 0.6);
    }
    addBox('sgnG', 0.08, 0.6, 2.4, signMats[1], X(-0.22), 3.0, Z(-6)); // GARAJE
    const iPatrulla = CAR_TYPES.findIndex((t) => t.n === 'Patrulla');
    const iPickup = CAR_TYPES.findIndex((t) => t.n === 'Pickup');
    makeCar(X(-8.5), Z(-2), 0, iPatrulla);
    makeCar(X(-4.5), Z(2), 0, iPickup);

    // sala de control (noreste): escritorio, monitores, cámaras y terminal
    addBox('desk', 3, 0.8, 1.2, M.wood, X(6), 0.4, Z(8.5));
    addCollider(X(6), Z(8.5), 3, 1.2);
    for (let k = 0; k < 3; k++) addBox('mon', 0.9, 0.6, 0.06, baseMats.screen, X(5.1 + k * 0.9), 1.25, Z(8.1));
    addBox('chair', 0.6, 0.5, 0.6, M.cloth, X(6), 0.45, Z(6.6));
    for (const [lx, lz] of [[0.4, 0.4], [8.6, 0.4]]) {
      addBox('cam', 0.3, 0.25, 0.3, poleMat, X(lx), 3.8, Z(lz));
      addBox('camL', 0.08, 0.08, 0.08, baseMats.camRed, X(lx), 3.7, Z(lz + 0.2));
    }
    interactables.push({ kind: 'terminal', x: X(6), z: Z(7.2) });

    // dormitorio (sureste): dos literas y taquillas
    for (const lz of [-3, -6.5]) {
      addBox('bunkLo', 2.0, 0.25, 0.9, M.cloth, X(2.5), 0.45, Z(lz));
      addCollider(X(2.5), Z(lz), 2.0, 0.9);
      addBox('bunkHi', 2.0, 0.25, 0.9, M.cloth, X(2.5), 1.6, Z(lz));
      for (const px of [1.5, 3.5]) for (const pz of [-0.4, 0.4]) addBox('post', 0.1, 1.2, 0.1, M.wood, X(px), 1.0, Z(lz + pz));
    }
    for (const lz of [-9.2, -8.2, -7.2]) {
      addBox('locker', 0.6, 2.0, 0.9, baseMats.locker, X(8.3), 1.0, Z(lz));
      addCollider(X(8.3), Z(lz), 0.6, 0.9);
      interactables.push({ kind: 'locker', cool: 0, x: X(7.4), z: Z(lz) });
    }

    // exterior: farol junto a la entrada
    addLamp(X(12), Z(11));

    // ---------- anexo (norte): cocina, comedor, almacén, oficina con descanso, entrenamiento ----------
    solid('aw', T, H, 14, -11, H / 2, 17);
    solid('an', 20, H, T, -1, H / 2, 24);
    solid('ae1', T, H, 3, 9, H / 2, 11.5);     // z 10..13
    solid('ae2', T, H, 9, 9, H / 2, 19.5);     // z 15..24 (puerta en z 13..15)
    solid('ae3', T, 1.0, 2, 9, 3.7, 14);       // dintel de la puerta
    solid('az1', 10, H, T, -6, H / 2, 17);     // pared entre filas, hueco en x[-1, 1]
    solid('az2', 8, H, T, 5, H / 2, 17);
    solid('av1a', T, H, 2, -3, H / 2, 11);     // cocina | comedor, hueco en z[12, 14]
    solid('av1b', T, H, 3, -3, H / 2, 15.5);
    solid('av2a', T, H, 2, 3, H / 2, 11);      // comedor | almacén
    solid('av2b', T, H, 3, 3, H / 2, 15.5);
    solid('av3a', T, H, 2, -1, H / 2, 18);     // oficina | entrenamiento, hueco en z[19, 21]
    solid('av3b', T, H, 3, -1, H / 2, 22.5);
    addBox('aroof', 20.8, 0.5, 14.8, roofMat, X(-1), H + 0.25, Z(17));
    for (const [lx, lz] of [[-7, 13.5], [0, 13.5], [6, 13.5], [-6, 21], [4, 21]]) addBox('ceil', 1.6, 0.08, 1.6, baseMats.ceil, X(lx), H - 0.12, Z(lz));

    // cocina
    addBox('counter', 0.6, 0.9, 4, M.wood, X(-10.3), 0.45, Z(13.5));
    addCollider(X(-10.3), Z(13.5), 0.6, 4);
    addBox('fridge', 0.8, 1.9, 0.8, baseMats.locker, X(-10.3), 0.95, Z(11));
    addCollider(X(-10.3), Z(11), 0.8, 0.8);
    // comedor
    addBox('table', 2.4, 0.75, 1.2, M.wood, X(0), 0.375, Z(13.5));
    addCollider(X(0), Z(13.5), 2.4, 1.2);
    for (const [lx, lz] of [[-1.5, 13.5], [1.5, 13.5], [0, 12.2], [0, 14.8]]) addBox('chair2', 0.5, 0.45, 0.5, M.cloth, X(lx), 0.225, Z(lz));
    // almacén: estantería, cajas y una caja de suministros que se puede abrir
    addBox('shelfA', 0.5, 2.2, 3, M.wood, X(8.4), 1.1, Z(12.5));
    addCollider(X(8.4), Z(12.5), 0.5, 3);
    addBox('crateA', 1, 1, 1, M.wood, X(7), 0.5, Z(15.5));
    addCollider(X(7), Z(15.5), 1, 1);
    interactables.push({ kind: 'locker', cool: 0, x: X(6.5), z: Z(12.5) });
    interactables.push({ kind: 'shop', x: X(-9), z: Z(13.5) });
    // oficina con zona de descanso
    addBox('desk2', 2.4, 0.8, 1, M.wood, X(-6), 0.4, Z(22.5));
    addCollider(X(-6), Z(22.5), 2.4, 1);
    addBox('mon2', 0.9, 0.6, 0.06, baseMats.screen, X(-6), 1.25, Z(22.1));
    addBox('file', 0.6, 1.4, 0.5, M.cloth, X(-10.2), 0.7, Z(20));
    addCollider(X(-10.2), Z(20), 0.6, 0.5);
    interactables.push({ kind: 'terminal', x: X(-6), z: Z(21.2) });
    addBox('sofa', 2.0, 0.6, 0.9, M.cloth, X(-8), 0.3, Z(18.5));
    addCollider(X(-8), Z(18.5), 2.0, 0.9);
    addBox('sofaB', 2.0, 0.7, 0.2, M.cloth, X(-8), 0.65, Z(18.05));
    // área de entrenamiento: saco y rack de pesas
    const bag = BABYLON.MeshBuilder.CreateCylinder('bag', { height: 1.2, diameter: 0.5, tessellation: 8 }, scene);
    bag.position.set(X(4), 2.1, Z(21)); bag.material = baseMats.barrel; cast(bag);
    addCollider(X(4), Z(21), 0.5, 0.5);
    addBox('rack', 2.0, 1.0, 0.6, poleMat, X(7), 0.5, Z(19.5));
    addCollider(X(7), Z(19.5), 2.0, 0.6);
    addBox('mat', 3, 0.05, 2, M.cloth, X(3), 0.03, Z(23));
    // puerta exterior del anexo (hacia la calle)
    const apivot = new BABYLON.TransformNode('annexPivot', scene);
    apivot.position.set(X(9), 0, Z(13));
    const adoor = addBox('annexDoor', 0.2, 2.4, 2.0, M.wood, 0, 1.2, 1);
    adoor.parent = apivot;
    adoor.position.set(0, 1.2, 1);
    addCollider(X(9), Z(14), 0.4, 2);
    const acol = colliders[colliders.length - 1];
    const ad = { mesh: adoor, pivot: apivot, mode: 'swing', open: false, t: 0, col: acol, saved: { x0: acol.x0, x1: acol.x1, z0: acol.z0, z1: acol.z1 } };
    doorAnims.push(ad);
    interactables.push({ kind: 'door', door: ad, x: X(9.6), z: Z(14) });
    addBox('sgnA', 0.08, 0.5, 3, signMats[2], X(9.12), 3.6, Z(19)); // ANEXO
    addLamp(X(-12), Z(25));
  }
  function toggleDoor(d) {
    d.open = !d.open;
    if (d.open) Object.assign(d.col, { x0: 1e9, x1: 1e9, z0: 1e9, z1: 1e9 });
    else Object.assign(d.col, d.saved);
  }
  function useInteractable(it) {
    if (it.kind === 'door') {
      toggleDoor(it.door);
      toast(it.door.open ? 'Puerta abierta' : 'Puerta cerrada');
      if (it.door.mode === 'slide' && it.door.open) { progress.stats.gate++; checkMissions(); }
    } else if (it.kind === 'locker') {
      const now = performance.now();
      if (now < it.cool) { toast('Taquilla vacía'); return; }
      const id = DROPS[(Math.random() * DROPS.length) | 0];
      const res = addItem(id);
      if (res !== 'ok') { toast(res === 'peso' ? 'Demasiado peso' : 'Inventario lleno'); return; }
      it.cool = now + 120000;
      toast('Encontraste: ' + ITEMS[id].name);
    } else if (it.kind === 'shop') {
      openShop();
    } else if (it.kind === 'terminal') {
      toast('Cámaras: 2 activas · Generador: apagado · Radio: estática');
    }
  }
  // puertas: se mueven suavemente hacia abierto o cerrado
  function updateDoors(dt) {
    for (const d of doorAnims) {
      const target = d.open ? 1 : 0;
      const step = dt * 2.2;
      if (d.t < target) d.t = Math.min(target, d.t + step);
      else if (d.t > target) d.t = Math.max(target, d.t - step);
      if (d.mode === 'swing') d.pivot.rotation.y = -d.t * Math.PI / 2;
      else d.mesh.position.y = d.y0 + d.t * 3.4;
    }
  }

  // ---------- personas (NPC): caminan, se sientan, trabajan y reaccionan ----------
  const NPC_BX = BASE_BLOCK.i * BLOCK, NPC_BZ = BASE_BLOCK.j * BLOCK; // origen de la base
  const NPC_CLOTHES = [[0.14, 0.2, 0.14], [0.3, 0.12, 0.1], [0.12, 0.14, 0.22], [0.35, 0.33, 0.25], [0.2, 0.2, 0.2]];
  const NPC_PANTS = [[0.1, 0.1, 0.12], [0.18, 0.14, 0.1], [0.12, 0.16, 0.2]];
  const ROLE_LINES = {
    Guardia: ['¡Alto ahí! Identifícate.', 'La puerta de garaje se abre desde la entrada.', 'Nadie entra de noche sin permiso.'],
    Mecánico: ['Si traes chatarra, te puedo arreglar algo.', 'Ese bate no te va a salvar en la carretera.', 'La patrulla del garaje todavía arranca.'],
    Cocinera: ['Hay lata de comida en el almacén, pero no te la comas toda.', 'Cierra la puerta del anexo, huele a muerte allá afuera.'],
    Superviviente: ['Hay un zombi en la esquina, ten cuidado.', '¿Tienes agua? Llevo días sin tomar.', 'En la oficina hay un sofá. Es lo único cómodo de aquí.', 'Se oyen golpes en el norte. No quiero saber qué es.'],
    Entrenador: ['Si vas a pelear, mantén la guardia alta.', 'El saco aguanta bien, pero no te confíes.'],
    Conductor: ['Mi auto se quedó sin gasolina dos calles atrás.', '¿Viste a esa cosa en el puente?', 'Los faros atraen zombis. Apágalos si te persiguen.'],
    Comerciante: ['Tengo vendas, si me traes chatarra.', 'Los saqueadores se llevaron todo de la tienda.', 'Hoy no hay ofertas.'],
  };
  const NPC_SPECS = [
    { name: 'Rubén', role: 'Guardia', kind: 'base', pose: 'stand', home: [NPC_BX + 10.5, NPC_BZ], yaw: -Math.PI / 2 },
    { name: 'Tomás', role: 'Mecánico', kind: 'base', pose: 'work', home: [NPC_BX - 9.5, NPC_BZ - 6.5], yaw: Math.PI },
    { name: 'Marta', role: 'Cocinera', kind: 'base', pose: 'work', home: [NPC_BX - 8.6, NPC_BZ + 13.5], yaw: -Math.PI / 2 },
    { name: 'Elena', role: 'Superviviente', kind: 'base', pose: 'sit', home: [NPC_BX - 8, NPC_BZ + 18.5], yaw: 0 },
    { name: 'Ernesto', role: 'Entrenador', kind: 'base', pose: 'work', home: [NPC_BX + 4, NPC_BZ + 19.6], yaw: 0 },
    { name: 'Lucía', role: 'Superviviente', kind: 'street', pose: 'walk' },
    { name: 'Mateo', role: 'Conductor', kind: 'street', pose: 'walk' },
    { name: 'Ana', role: 'Superviviente', kind: 'street', pose: 'walk' },
    { name: 'Javier', role: 'Comerciante', kind: 'street', pose: 'walk' },
    { name: 'Sofía', role: 'Superviviente', kind: 'street', pose: 'walk' },
    { name: 'Marcos', role: 'Conductor', kind: 'street', pose: 'walk' },
  ];
  const npcs = [];
  function createNPCs() {
    for (const s of NPC_SPECS) {
      const cloth = pbr('npc-cloth-' + npcs.length, pick(NPC_CLOTHES), 0.8);
      const pants = pbr('npc-pants-' + npcs.length, pick(NPC_PANTS), 0.85);
      const h = buildHuman('npc', { cloth, pants, skin: M.skin, arm: cloth });
      let x, z;
      if (s.kind === 'base') { x = s.home[0]; z = s.home[1]; }
      else { const sp = nearSpot(20, 70); x = sp[0]; z = sp[1]; }
      npcs.push({
        name: s.name, role: s.role, kind: s.kind, pose: s.pose, h,
        x, z, home: { x, z }, yaw: s.yaw || 0,
        state: 'idle', timer: rr(1, 4), tx: x, tz: z,
        flee: 0, fleeYaw: 0, talkT: 0, gave: false, t: rr(0, 6),
      });
    }
  }
  function npcStep(n, nx, nz) {
    const p = pushOut(nx, nz, 0.4);
    n.x = clamp(p[0], -WORLD, WORLD);
    n.z = clamp(p[1], -WORLD, WORLD);
  }
  // los peatones y la gente que trabaja huyen si el jugador ataca cerca
  function scareNPCs(x, z, r) {
    for (const n of npcs) {
      if (n.role === 'Guardia') continue; // el guardia se queda en su puesto
      if (Math.hypot(n.x - x, n.z - z) < r) {
        n.flee = 5;
        n.fleeYaw = Math.atan2(n.x - x, n.z - z);
        n.state = 'idle';
      }
    }
  }
  function npcInteract(n) {
    n.talkT = 4;
    if (window.AZAudio) AZAudio.play('talk');
    progress.stats.talks++;
    checkMissions();
    n.yaw = Math.atan2(P.x - n.x, P.z - n.z);
    toast(n.name + ' (' + n.role + '): ' + pick(ROLE_LINES[n.role]));
    if (!n.gave && (n.role === 'Superviviente' || n.role === 'Comerciante')) {
      if (addItem('water') === 'ok') { n.gave = true; toast('Te dio agua embotellada'); }
    }
  }
  function updateNPCs(dt) {
    const on = state === 'play' && !mpMode;
    for (const n of npcs) {
      if (!on) { n.h.root.setEnabled(false); continue; }
      let d = Math.hypot(n.x - P.x, n.z - P.z);
      if (n.kind === 'street' && d > 180) {
        // peatón lejano: reaparece cerca del jugador
        const sp = nearSpot(30, 90);
        n.x = sp[0]; n.z = sp[1]; n.home = { x: n.x, z: n.z };
        n.state = 'idle'; n.timer = rr(1, 3); n.flee = 0;
        d = Math.hypot(n.x - P.x, n.z - P.z);
      }
      const visible = d < 160;
      n.h.root.setEnabled(visible);
      if (!visible) continue;
      n.t += dt;
      n.talkT = Math.max(0, n.talkT - dt);
      let moving = false, amp = 0.6;
      if (n.flee > 0) {
        // huye del jugador
        n.flee -= dt;
        npcStep(n, n.x + Math.sin(n.fleeYaw) * 3.2 * dt, n.z + Math.cos(n.fleeYaw) * 3.2 * dt);
        n.yaw = n.fleeYaw; moving = true; amp = 1.0;
      } else if (n.kind === 'street' && n.talkT <= 0) {
        if (n.state === 'walk') {
          const dx = n.tx - n.x, dz = n.tz - n.z, dd = Math.hypot(dx, dz);
          if (dd < 0.3) { n.state = 'idle'; n.timer = rr(2, 5); }
          else {
            const st = Math.min(dd, 1.2 * dt);
            npcStep(n, n.x + (dx / dd) * st, n.z + (dz / dd) * st);
            n.yaw = Math.atan2(dx, dz); moving = true;
          }
        } else {
          n.timer -= dt;
          if (n.timer <= 0) {
            const a = rr(0, Math.PI * 2), r = rr(3, 14);
            n.tx = n.home.x + Math.cos(a) * r; n.tz = n.home.z + Math.sin(a) * r;
            n.state = 'walk';
          }
        }
      }
      // reacción: mira al jugador cuando está cerca o le habla
      if (!moving && n.flee <= 0 && (d < 7 || n.talkT > 0)) n.yaw = Math.atan2(P.x - n.x, P.z - n.z);
      const h = n.h;
      if (n.pose === 'sit') {
        h.root.position.set(n.x, 0.42, n.z); h.root.rotation.y = n.yaw;
        h.legL.rotation.x = -1.5; h.legR.rotation.x = -1.5;
        h.armL.rotation.x = -0.4; h.armR.rotation.x = -0.4;
      } else if (n.pose === 'work' && n.flee <= 0 && n.talkT <= 0) {
        h.root.position.set(n.x, 0, n.z); h.root.rotation.y = n.yaw;
        const s = Math.sin(n.t * 5);
        h.armR.rotation.x = -0.9 + s * 0.5; h.armL.rotation.x = -0.9 - s * 0.5;
        h.legL.rotation.x = 0; h.legR.rotation.x = 0;
      } else {
        h.root.position.set(n.x, 0, n.z); h.root.rotation.y = n.yaw;
        animateHuman(h, n.t * 6, moving ? amp : 0, false);
      }
    }
  }

  // ---------- cinemática de introducción (solo la primera vez) ----------
  const INTRO_KEY = 'apocalypse-zero:intro';
  const INTRO_DUR = 18000;
  let introActive = false, introT0 = 0, introLayer = null, introCap = null, introCapText = '';
  let introDone = false;
  try { introDone = localStorage.getItem(INTRO_KEY) === '1'; } catch (e) { introDone = false; }
  // recorrido de cámara por la base, desde el aire hasta la entrada
  const INTRO_PATH = [
    { t: 0, p: [-150, 45, -70], l: [-102, 0, 0] },
    { t: 0.3, p: [-132, 20, -38], l: [-102, 2, 0] },
    { t: 0.55, p: [-112, 5, -12], l: [-110, 1.2, -6] },
    { t: 0.8, p: [-84, 3.2, 6], l: [-96, 1.6, 0] },
    { t: 1, p: [-78, 16, 42], l: [-102, 0, 4] },
  ];
  const INTRO_CAPS = [
    [0.04, 'APOCALYPSE ZERO'],
    [0.3, 'Nadie sabe qué pasó en la ciudad.'],
    [0.55, 'Aquí todavía hay gente que resiste.'],
    [0.8, 'Sobrevive.'],
  ];
  function introPose(f) {
    let i = 0;
    while (i < INTRO_PATH.length - 2 && f > INTRO_PATH[i + 1].t) i++;
    const a = INTRO_PATH[i], b = INTRO_PATH[i + 1];
    let u = clamp((f - a.t) / (b.t - a.t), 0, 1);
    u = u * u * (3 - 2 * u); // suavizado
    const mix = (p, q) => [0, 1, 2].map((k) => p[k] + (q[k] - p[k]) * u);
    return { p: mix(a.p, b.p), l: mix(a.l, b.l) };
  }
  let introReplay = false;
  function startIntro() {
    introActive = true;
    introT0 = performance.now();
    const layer = document.createElement('div');
    layer.style.cssText = 'position:fixed;inset:0;z-index:50;cursor:pointer;';
    const bar = (css) => {
      const d = document.createElement('div');
      d.style.cssText = 'position:absolute;left:0;right:0;background:#000;' + css;
      return d;
    };
    layer.appendChild(bar('top:0;height:11vh;'));
    const bottom = bar('bottom:0;height:11vh;display:flex;align-items:center;justify-content:center;');
    introCap = document.createElement('div');
    introCap.style.cssText = 'color:#d8d2c4;font:18px Georgia,serif;letter-spacing:.08em;text-align:center;padding:0 16px;text-shadow:0 0 8px #000;';
    bottom.appendChild(introCap);
    layer.appendChild(bottom);
    const hint = document.createElement('div');
    hint.textContent = 'Toca para saltar';
    hint.style.cssText = 'position:absolute;right:14px;top:calc(11vh + 6px);color:#8a8475;font:12px sans-serif;text-shadow:0 0 6px #000;';
    layer.appendChild(hint);
    layer.addEventListener('click', endIntro);
    document.body.appendChild(layer);
    introLayer = layer;
    introCapText = '';
    setState('intro');
  }
  function updateIntroCaption(f) {
    let text = '';
    for (const [t, s] of INTRO_CAPS) if (f >= t) text = s;
    if (text !== introCapText) { introCapText = text; introCap.textContent = text; }
  }
  function endIntro() {
    if (!introActive) return;
    introActive = false;
    if (introReplay) {
      introReplay = false;
      if (introLayer) { introLayer.remove(); introLayer = null; }
      setState('menu');
      return;
    }
    introDone = true;
    try { localStorage.setItem(INTRO_KEY, '1'); } catch (e) { /* ignorar */ }
    if (introLayer) { introLayer.remove(); introLayer = null; }
    startRun();
  }

  // ---------- dinero, tienda, misiones y guardado ----------
  const SAVE_KEY = 'apocalypse-zero:progress';
  const progress = { coins: 0, totalKills: 0, stats: { pickups: 0, talks: 0, gate: 0 }, done: {} };
  function loadProgress() {
    try {
      const d = JSON.parse(localStorage.getItem(SAVE_KEY) || '{}');
      progress.coins = d.coins | 0;
      progress.totalKills = d.totalKills | 0;
      Object.assign(progress.stats, d.stats || {});
      Object.assign(progress.done, d.done || {});
    } catch (e) { /* sin almacenamiento: se empieza de cero */ }
  }
  function saveProgress() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(progress)); } catch (e) { /* ignorar */ }
  }
  const SHOP_ITEMS = [
    { id: 'water', price: 4 }, { id: 'food', price: 6 }, { id: 'bandage', price: 12 },
    { id: 'wrench', price: 25 }, { id: 'jacket', price: 40 },
  ];
  const SELL_PRICE = { scrap: 3 };
  const MISSIONS = [
    { id: 'kills10', text: 'Elimina 10 zombis', goal: 10, get: () => progress.totalKills, reward: 40 },
    { id: 'pick3', text: 'Recoge 3 objetos del suelo', goal: 3, get: () => progress.stats.pickups, reward: 25 },
    { id: 'talk3', text: 'Habla con 3 personas', goal: 3, get: () => progress.stats.talks, reward: 30 },
    { id: 'gate', text: 'Abre la puerta de garaje', goal: 1, get: () => progress.stats.gate, reward: 20 },
  ];
  function checkMissions() {
    let changed = false;
    for (const m of MISSIONS) {
      if (progress.done[m.id] || m.get() < m.goal) continue;
      progress.done[m.id] = true;
      progress.coins += m.reward;
      changed = true;
      toast('Misión cumplida: ' + m.text + ' (+' + m.reward + ' monedas)');
    }
    if (changed) saveProgress();
  }
  function openShop(from) { invReturn = from || 'play'; setState('shop'); renderShop(); }
  function buyItem(id) {
    const s = SHOP_ITEMS.find((x) => x.id === id);
    if (progress.coins < s.price) { toast('No tienes suficientes monedas'); return; }
    const res = addItem(id);
    if (res !== 'ok') { toast(res === 'peso' ? 'Demasiado peso' : 'Inventario lleno'); return; }
    progress.coins -= s.price;
    if (window.AZAudio) AZAudio.play('buy');
    saveProgress();
    renderShop();
    toast('Compraste ' + ITEMS[id].name);
  }
  function sellStack(stack) {
    const price = SELL_PRICE[stack.id];
    if (!price) return;
    removeOne(stack);
    progress.coins += price;
    saveProgress();
    renderShop();
    toast('Vendiste por ' + price + ' monedas');
  }
  function fillTable(box, head, rows) {
    box.textContent = '';
    const tbl = document.createElement('table');
    tbl.className = 'tbl';
    const tr0 = document.createElement('tr');
    for (const h of head) { const th = document.createElement('th'); th.textContent = h; tr0.appendChild(th); }
    const thead = document.createElement('thead');
    thead.appendChild(tr0);
    tbl.appendChild(thead);
    const tb = document.createElement('tbody');
    for (const r of rows) {
      const tr = document.createElement('tr');
      for (const c of r) {
        const td = document.createElement('td');
        if (c instanceof Node) td.appendChild(c); else td.textContent = c;
        tr.appendChild(td);
      }
      tb.appendChild(tr);
    }
    tbl.appendChild(tb);
    box.appendChild(tbl);
  }
  function smallBtn(label, fn) {
    const b = document.createElement('button');
    b.textContent = label;
    b.addEventListener('click', fn);
    return b;
  }
  function renderShop() {
    $('shopCoins').textContent = 'Monedas: ' + progress.coins;
    fillTable($('shopBuy'), ['Objeto', 'Precio', ''],
      SHOP_ITEMS.map((s) => [ITEMS[s.id].name, s.price + ' mon.', smallBtn('COMPRAR', () => buyItem(s.id))]));
    const sellable = inventory.filter((st) => SELL_PRICE[st.id]);
    fillTable($('shopSell'), ['Objeto', 'Cantidad', ''],
      sellable.length
        ? sellable.map((st) => [ITEMS[st.id].name, 'x' + st.qty, smallBtn('VENDER ' + SELL_PRICE[st.id], () => sellStack(st))])
        : [['No tienes nada que vender', '', '']]);
    fillTable($('shopMissions'), ['Misión', 'Progreso', 'Estado'],
      MISSIONS.map((m) => [m.text, Math.min(m.get(), m.goal) + ' / ' + m.goal, progress.done[m.id] ? 'Completada' : 'En curso']));
  }
  document.querySelectorAll('[data-close-shop]').forEach((b) => {
    b.addEventListener('click', () => setState(invReturn));
  });

  // ---------- día y noche, clima dinámico ----------
  const DAY_LEN = 720; // segundos reales por día (12 minutos)
  let dayT = 0.3; // 0 = medianoche, 0.25 = amanecer, 0.5 = mediodía, 0.75 = atardecer
  let weather = 'clear', weatherT = 90, rainLevel = 0, rainTarget = 0;
  const rainNode = new BABYLON.TransformNode('rainNode', scene);
  rainNode.position.set(0, 12, 0);
  const rainTex = new BABYLON.DynamicTexture('rainTex', { width: 32, height: 32 }, scene, false);
  {
    const c = rainTex.getContext();
    c.clearRect(0, 0, 32, 32);
    const grd = c.createRadialGradient(16, 16, 0, 16, 16, 16);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = grd;
    c.fillRect(0, 0, 32, 32);
    rainTex.hasAlpha = true;
    rainTex.update();
  }
  const rain = new BABYLON.ParticleSystem('rain', config.quality === 'low' ? 300 : 900, scene);
  rain.particleTexture = rainTex;
  rain.emitter = rainNode;
  rain.minEmitBox = new BABYLON.Vector3(-16, 0, -16);
  rain.maxEmitBox = new BABYLON.Vector3(16, 0, 16);
  rain.direction1 = new BABYLON.Vector3(-0.8, -12, -0.4);
  rain.direction2 = new BABYLON.Vector3(0.8, -14, 0.4);
  rain.minEmitPower = 1; rain.maxEmitPower = 1.2;
  rain.minSize = 0.03; rain.maxSize = 0.06;
  rain.minLifeTime = 0.6; rain.maxLifeTime = 0.9;
  rain.color1 = new BABYLON.Color4(0.75, 0.8, 0.85, 0.45);
  rain.color2 = new BABYLON.Color4(0.6, 0.65, 0.7, 0.3);
  rain.emitRate = 0;
  rain.start();
  const SKY_NIGHT = [0.03, 0.04, 0.07], SKY_DAY = [0.42, 0.45, 0.48];
  function updateEnvironment(dt) {
    const running = state === 'play' && !mpMode;
    if (running) {
      dayT = (dayT + dt / DAY_LEN) % 1;
      weatherT -= dt;
      if (weatherT <= 0) {
        const r = Math.random();
        const prev = weather;
        weather = r < 0.55 ? 'clear' : r < 0.8 ? 'cloud' : 'rain';
        rainTarget = weather === 'rain' ? 1 : 0;
        weatherT = 90 + Math.random() * 110;
        if (prev !== 'rain' && weather === 'rain') toast('Empieza a llover');
        else if (prev === 'rain' && weather !== 'rain') toast('Deja de llover');
      }
    }
    rainLevel += (rainTarget - rainLevel) * Math.min(1, dt * 0.5);
    // el sol sigue la hora del día: sale a las 6, llega arriba al mediodía y se pone a las 18
    const e = Math.sin((dayT - 0.25) * Math.PI * 2);
    const daylight = clamp((e + 0.12) / 0.3, 0, 1);
    sun.direction.set(-0.5, -Math.max(0.2, e), -0.35);
    sun.intensity = 0.45 * daylight * (1 - rainLevel * 0.4);
    hemi.intensity = 0.12 + 0.33 * daylight - rainLevel * 0.05;
    const k = (1 - rainLevel * 0.25);
    const f = (i) => (SKY_NIGHT[i] + (SKY_DAY[i] - SKY_NIGHT[i]) * daylight) * k;
    scene.fogColor = new BABYLON.Color3(f(0), f(1), f(2));
    scene.fogDensity = (config.quality === 'low' ? 0.03 : 0.02) * (1 + rainLevel * 0.6);
    rainNode.position.set(P.x, 12, P.z);
    rain.emitRate = config.quality === 'low' ? 0 : (running || inRun() ? 520 * rainLevel : 0);
  }

  // zombis y objetos que se quedan muy lejos reaparecen cerca del jugador
  function respawnFar() {
    for (const p of pickups) {
      if (Math.hypot(p.x - P.x, p.z - P.z) > 180) {
        const s = nearSpot(30, 120);
        p.x = s[0]; p.z = s[1];
        p.mesh.position.set(s[0], 0.2, s[1]);
      }
    }
    for (const z of zombies) {
      if (!z.dead && Math.hypot(z.x - P.x, z.z - P.z) > 200) reviveZombie(z);
    }
  }

  // ---------- personajes (esqueleto simple con articulaciones) ----------
  function part(parent, name, w, h, d, mat, x, y, z) {
    const m = BABYLON.MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
    m.parent = parent; m.material = mat; m.position.set(x, y, z);
    return cast(m);
  }
  function buildHuman(name, mats) {
    const root = new BABYLON.TransformNode(name, scene);
    part(root, name + '-torso', 0.52, 0.72, 0.3, mats.cloth, 0, 1.2, 0);
    const head = BABYLON.MeshBuilder.CreateSphere(name + '-head', { diameter: 0.28, segments: 8 }, scene);
    head.parent = root; head.material = mats.skin; head.position.set(0, 1.7, 0); cast(head);
    const limb = (x, y, len, mat) => {
      const pivot = new BABYLON.TransformNode(name + '-pivot', scene);
      pivot.parent = root; pivot.position.set(x, y, 0);
      part(pivot, name + '-limb', 0.18, len, 0.18, mat, 0, -len / 2, 0);
      return pivot;
    };
    const h = {
      root,
      legL: limb(-0.13, 0.8, 0.8, mats.pants),
      legR: limb(0.13, 0.8, 0.8, mats.pants),
      armL: limb(-0.36, 1.5, 0.62, mats.arm || mats.cloth),
      armR: limb(0.36, 1.5, 0.62, mats.arm || mats.cloth),
    };
    if (mats.shoe) {
      part(h.legL, name + '-shoe', 0.24, 0.12, 0.36, mats.shoe, 0, -0.86, 0.08);
      part(h.legR, name + '-shoe', 0.24, 0.12, 0.36, mats.shoe, 0, -0.86, 0.08);
    }
    if (mats.watch) part(h.armL, name + '-watch', 0.2, 0.1, 0.2, mats.watch, 0, -0.5, 0);
    if (mats.hair) {
      if (mats.hairStyle === 'ponytail') {
        part(h.root, name + '-hair', 0.3, 0.1, 0.3, mats.hair, 0, 1.87, 0);
        part(h.root, name + '-tail', 0.12, 0.34, 0.12, mats.hair, 0, 1.7, -0.2);
      } else {
        // pelo rizado: pequeñas esferas sobre la cabeza
        for (const [hx, hy, hz] of [[0, 1.91, 0], [-0.1, 1.87, 0.02], [0.1, 1.87, 0.02], [0, 1.86, -0.1], [-0.08, 1.85, -0.08], [0.08, 1.85, -0.08]]) {
          const s = BABYLON.MeshBuilder.CreateSphere(name + '-curl', { diameter: 0.14, segments: 6 }, scene);
          s.parent = h.root; s.position.set(hx, hy, hz); s.material = mats.hair; cast(s);
        }
      }
    }
    return h;
  }
  function animateHuman(h, t, amp, armsUp) {
    h.legL.rotation.x = Math.sin(t) * amp;
    h.legR.rotation.x = -Math.sin(t) * amp;
    if (armsUp) {
      h.armL.rotation.x = -1.2; h.armR.rotation.x = -1.2;
    } else {
      h.armL.rotation.x = -Math.sin(t) * amp * 0.8;
      h.armR.rotation.x = Math.sin(t) * amp * 0.8;
    }
  }

  // ---------- objetos ----------
  const ITEMS = {
    bat: { name: 'Bate de béisbol', cat: 'Armas', w: 1.2, rarity: 'Común', dur: 100, equip: true, dmg: 34 },
    wrench: { name: 'Llave inglesa', cat: 'Herramientas', w: 0.9, rarity: 'Común', dur: 80, equip: true, dmg: 22 },
    water: { name: 'Agua embotellada', cat: 'Bebidas', w: 0.5, rarity: 'Común' },
    food: { name: 'Lata de comida', cat: 'Alimentos', w: 0.4, rarity: 'Común', heal: 5 },
    bandage: { name: 'Vendaje', cat: 'Medicamentos', w: 0.1, rarity: 'Poco común', heal: 25 },
    scrap: { name: 'Chatarra', cat: 'Materiales', w: 1.0, rarity: 'Común' },
    jacket: { name: 'Chaqueta de cuero', cat: 'Ropa', w: 1.5, rarity: 'Raro' },
  };
  const DROPS = ['water', 'food', 'bandage', 'wrench', 'scrap', 'jacket'];
  const MAX_W = 15, MAX_SLOTS = 16;
  let inventory = [{ id: 'bat', qty: 1, dur: 100 }, { id: 'water', qty: 1, dur: null }];
  let equipped = 'bat';
  const invWeight = () => inventory.reduce((s, it) => s + ITEMS[it.id].w * it.qty, 0);
  function addItem(id) {
    const def = ITEMS[id];
    if (invWeight() + def.w > MAX_W) return 'peso';
    const stack = !def.dur && inventory.find((s) => s.id === id);
    if (stack) { stack.qty++; return 'ok'; }
    if (inventory.length >= MAX_SLOTS) return 'espacio';
    inventory.push({ id, qty: 1, dur: def.dur || null });
    return 'ok';
  }
  function removeOne(stack) {
    if (--stack.qty <= 0) inventory.splice(inventory.indexOf(stack), 1);
  }

  const pickups = [];
  function spawnPickup(id) {
    const sp = nearSpot(30, 120);
    const x = sp[0], z = sp[1];
    const mesh = BABYLON.MeshBuilder.CreateBox('pickup', { size: 0.4 }, scene);
    mesh.position.set(x, 0.2, z);
    mesh.material = M.pickup;
    pickups.push({ id, x, z, mesh });
  }

  // ---------- jugador ----------
  const P = { x: 0, z: 12, y: 0, vy: 0, hp: 100, alive: true, grounded: true, crouch: false, scale: 1, t: 0, meleeCd: 0, swing: 0 };
  let yaw = 0, pitch = 0.1, jumpReq = false;
  const charMats = {
    skinTan: pbr('skinTan', [0.78, 0.55, 0.38], 0.6),
    skinPale: pbr('skinPale', [0.84, 0.68, 0.58], 0.6),
    blackCargo: pbr('blackCargo', [0.06, 0.06, 0.07], 0.85),
    hairBlack: pbr('hairBlack', [0.04, 0.035, 0.035], 0.6),
    hairSilver: pbr('hairSilver', [0.72, 0.73, 0.76], 0.55),
    blackTop: pbr('blackTop', [0.05, 0.05, 0.06], 0.8),
    grayHood: pbr('grayHood', [0.45, 0.46, 0.48], 0.85),
    denim: pbr('denim', [0.36, 0.42, 0.5], 0.85),
    shoeWhite: pbr('shoeW', [0.9, 0.9, 0.88], 0.5),
    bootBlack: pbr('bootB', [0.04, 0.04, 0.05], 0.7),
    watchDark: pbr('watch', [0.02, 0.02, 0.02], 0.3, 0.6),
  };
  const PLAYER_MODELS = {
    hombre: { mats: { cloth: charMats.skinTan, arm: charMats.skinTan, pants: charMats.blackCargo, skin: charMats.skinTan, shoe: charMats.shoeWhite, hair: charMats.hairBlack, hairStyle: 'curly', watch: charMats.watchDark } },
    mujer: { mats: { cloth: charMats.blackTop, arm: charMats.grayHood, pants: charMats.denim, skin: charMats.skinPale, shoe: charMats.bootBlack, hair: charMats.hairSilver, hairStyle: 'ponytail' } },
  };
  let human = null;
  const batMesh = BABYLON.MeshBuilder.CreateCylinder('bat', { height: 0.8, diameter: 0.06, tessellation: 6 }, scene);
  batMesh.material = M.wood;
  function buildPlayerModel(kind) {
    const spec = PLAYER_MODELS[kind] || PLAYER_MODELS.hombre;
    batMesh.parent = null;
    if (human) human.root.dispose();
    human = buildHuman('player', spec.mats);
    batMesh.parent = human.armR;
    batMesh.position.set(0, -0.6, 0);
    if (typeof syncPlayerVisible === 'function') syncPlayerVisible();
  }
  buildPlayerModel(config.character || 'hombre');

  // ---------- zombis ----------
  const zombies = [];
  // Tipos de zombi (esta versión: normal, rápido y resistente)
  const ZTYPES = {
    normal: { hp: 70, spd: 1.7, dmg: 10, scale: 1, color: [0.5, 0.64, 0.4] },
    rapido: { hp: 45, spd: 3.3, dmg: 8, scale: 0.92, color: [0.7, 0.5, 0.36] },
    resistente: { hp: 160, spd: 1.2, dmg: 18, scale: 1.18, color: [0.36, 0.5, 0.36] },
  };
  function pickZType() {
    const r = rnd();
    return r < 0.6 ? 'normal' : r < 0.85 ? 'rapido' : 'resistente';
  }
  const barMat = new BABYLON.StandardMaterial('zbarMat', scene);
  barMat.disableLighting = true;
  barMat.emissiveColor = new BABYLON.Color3(0.85, 0.85, 0.85);
  barMat.backFaceCulling = false;
  // detalles de los zombis: ropa variada, ojos brillantes y manchas de sangre
  const SHIRTS = [[0.22, 0.24, 0.3], [0.36, 0.1, 0.08], [0.25, 0.3, 0.2], [0.42, 0.38, 0.26], [0.12, 0.12, 0.13]];
  const PANTS = [[0.14, 0.16, 0.22], [0.24, 0.2, 0.14], [0.1, 0.1, 0.11]];
  const eyeMat = new BABYLON.StandardMaterial('zeye', scene);
  eyeMat.emissiveColor = new BABYLON.Color3(1, 0.55, 0.1);
  eyeMat.disableLighting = true;
  const bloodMat = pbr('zblood', [0.22, 0.02, 0.02], 0.4);
  function decorateZombie(h) {
    for (const sx of [-0.065, 0.065]) {
      const eye = BABYLON.MeshBuilder.CreateSphere('zeye', { diameter: 0.07, segments: 4 }, scene);
      eye.parent = h.root;
      eye.position.set(sx, 1.72, 0.14);
      eye.material = eyeMat;
    }
    part(h.root, 'zblood', 0.22, 0.3, 0.01, bloodMat, 0.06, 1.2, 0.155);
    part(h.root, 'zrip', 0.12, 0.08, 0.01, bloodMat, -0.1, 0.9, 0.155);
  }
  // piel de zombi: manchas, venas y moretones (una textura compartida)
  const zSkinTex = new BABYLON.DynamicTexture('zSkinTex', { width: 128, height: 128 }, scene, true);
  {
    const c = zSkinTex.getContext();
    c.fillStyle = '#8f9f7e';
    c.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 260; i++) {
      c.fillStyle = Math.random() < 0.5 ? 'rgba(40,50,35,0.25)' : 'rgba(200,210,180,0.15)';
      c.fillRect(Math.random() * 128, Math.random() * 128, 1 + Math.random() * 3, 1 + Math.random() * 3);
    }
    c.strokeStyle = 'rgba(60,70,95,0.55)';
    c.lineWidth = 1;
    for (let i = 0; i < 14; i++) {
      c.beginPath();
      let x = Math.random() * 128, y = Math.random() * 128;
      c.moveTo(x, y);
      for (let k = 0; k < 4; k++) { x += (Math.random() - 0.5) * 20; y += (Math.random() - 0.5) * 20; c.lineTo(x, y); }
      c.stroke();
    }
    for (let i = 0; i < 6; i++) {
      c.fillStyle = 'rgba(70,40,80,0.35)';
      c.beginPath();
      c.arc(Math.random() * 128, Math.random() * 128, 4 + Math.random() * 8, 0, Math.PI * 2);
      c.fill();
    }
    zSkinTex.update();
  }
  const zHairMats = [[0.05, 0.04, 0.04], [0.23, 0.18, 0.12], [0.55, 0.55, 0.55], [0.35, 0.25, 0.15]].map((c, n) => pbr('zhair' + n, c, 0.9));
  function makeZombie() {
    const type = pickZType();
    const def = ZTYPES[type];
    const mat = pbr('zombie-' + type, def.color, 0.7);
    mat.albedoTexture = zSkinTex;
    const shirt = SHIRTS[(Math.random() * SHIRTS.length) | 0];
    const pants = PANTS[(Math.random() * PANTS.length) | 0];
    const h = buildHuman('zombie', {
      cloth: pbr('zshirt-' + zombies.length, shirt, 0.9),
      pants: pbr('zpants-' + zombies.length, pants, 0.9),
      skin: mat, arm: mat,
    });
    decorateZombie(h);
    // pelo desordenado y, a veces, una camiseta rasgada que deja ver la piel
    part(h.root, 'zhair', 0.32, 0.12, 0.32, zHairMats[(Math.random() * zHairMats.length) | 0], 0, 1.87, 0);
    part(h.root, 'ztuft', 0.14, 0.12, 0.14, zHairMats[(Math.random() * zHairMats.length) | 0], rr(-0.1, 0.1), 1.95, rr(-0.08, 0.04));
    if (Math.random() < 0.5) part(h.root, 'zrag', 0.2, 0.32, 0.02, mat, rr(-0.15, 0.15), 1.25, 0.16);
    h.root.scaling.setAll(def.scale);
    const bar = BABYLON.MeshBuilder.CreatePlane('zbar', { width: 0.9, height: 0.09 }, scene);
    bar.parent = h.root;
    bar.position.set(0, 2.05, 0);
    bar.billboardMode = BABYLON.Mesh.BILLBOARDMODE_ALL;
    bar.material = barMat;
    bar.setEnabled(false);
    h.armL.rotation.x = -1.2; h.armR.rotation.x = -1.2;
    const z = { type, def, h, mat, bar, x: 0, z: 0, hp: def.hp, state: 'wander', cool: 0, tx: 0, tz: 0, wt: 0, dead: false, respawn: 0, flash: 0, yaw: 0, anim: 0, home: { x: 0, z: 0 }, alertT: 0 };
    zombies.push(z);
    return z;
  }
  // Sonido: los zombis cercanos al ruido (golpes) se alertan durante unos segundos
  function alertZombies(x, z, radius) {
    for (const zo of zombies) {
      if (zo.dead) continue;
      if (Math.hypot(zo.x - x, zo.z - z) <= radius) { zo.state = 'chase'; zo.alertT = 6; }
    }
  }
  function reviveZombie(z) {
    const sp = nearSpot(28, 110);
    const x = sp[0], zz = sp[1];
    z.x = x; z.z = zz; z.home = { x, z: zz }; z.tx = x; z.tz = zz; z.wt = 0;
    z.hp = z.def.hp; z.dead = false; z.state = 'wander'; z.cool = 0; z.flash = 0; z.alertT = 0;
    z.h.root.setEnabled(true);
  }
  function updateZombie(z, dt) {
    if (z.dead) {
      z.respawn -= dt;
      if (z.respawn <= 0) reviveZombie(z);
      return;
    }
    const dx = P.x - z.x, dz = P.z - z.z;
    const d = Math.hypot(dx, dz) || 0.001;
    if (z.alertT > 0) z.alertT -= dt;
    if (P.alive && d < 22) z.state = 'chase';
    else if (z.state === 'chase' && d > 34 && z.alertT <= 0) z.state = 'wander';

    let mx = 0, mz = 0, sp = 0;
    if (z.state === 'chase') {
      if (d > 1.3) { mx = dx / d; mz = dz / d; sp = z.def.spd; }
      else {
        z.cool -= dt;
        if (z.cool <= 0 && P.alive) { z.cool = 1.2; hurtPlayer(z.def.dmg, z.x, z.z); }
      }
    } else {
      z.wt -= dt;
      if (z.wt <= 0) {
        z.wt = 2 + rnd() * 3;
        const a = rnd() * Math.PI * 2;
        z.tx = z.home.x + Math.sin(a) * 6; z.tz = z.home.z + Math.cos(a) * 6;
      }
      const wx = z.tx - z.x, wz = z.tz - z.z, wd = Math.hypot(wx, wz);
      if (wd > 0.5) { mx = wx / wd; mz = wz / wd; sp = 0.6; }
    }
    if (sp > 0) {
      const p = pushOut(z.x + mx * sp * dt, z.z + mz * sp * dt, 0.45);
      z.x = clamp(p[0], -WORLD, WORLD); z.z = clamp(p[1], -WORLD, WORLD);
      z.yaw = Math.atan2(mx, mz);
      z.anim += dt * sp * 2;
    }
    z.mat.emissiveColor = z.flash > 0 ? RED : NONE;
    z.flash = Math.max(0, z.flash - dt);
    z.h.root.position.set(z.x, 0, z.z);
    z.h.root.rotation.y = z.yaw;
    z.bar.scaling.x = Math.max(0.01, z.hp / z.def.hp);
    z.bar.setEnabled(z.state === 'chase' || z.flash > 0);
    animateHuman(z.h, z.anim, sp > 0 ? 0.6 : 0, true);
  }
  function killZombie(z) {
    z.dead = true; z.respawn = 20;
    if (window.AZAudio) AZAudio.play('hit');
    z.h.root.setEnabled(false);
    kills++; score += 100;
    progress.totalKills++;
    progress.coins += Math.round(3 + Math.random() * 9);
    checkMissions();
    saveProgress();
    toast('Zombi eliminado');
  }

  // ---------- autos conducibles ----------
  const cars = [];
  let driving = null; // auto en el que vas (null = a pie)
  const tireMat = pbr('tire', [0.04, 0.04, 0.04], 0.9);
  const chromeMat = pbr('chrome', [0.8, 0.8, 0.82], 0.15, 1);
  const carDarkMat = pbr('carDark', [0.05, 0.05, 0.05], 0.5);
  const tailMat = new BABYLON.StandardMaterial('tailLamp', scene);
  tailMat.emissiveColor = new BABYLON.Color3(0.9, 0.05, 0.03);
  tailMat.disableLighting = true;
  const glassMat = pbr('glass', [0.05, 0.07, 0.09], 0.15, 0.6);
  // Tipos de auto: cada uno con carrocería, cabina y conducción propias.
  // body: [ancho, alto, largo], y0: altura de la base, cab: [ancho, alto, largo, z, y] de la cabina
  const CAR_TYPES = [
    { n: 'Sedán', body: [2.0, 0.8, 4.4], y0: 0.3, cab: [1.8, 0.7, 2.3, -0.2, 1.4], col: [0.32, 0.32, 0.34], vmax: 15, acc: 12 },
    { n: 'Deportivo', body: [2.0, 0.55, 4.3], y0: 0.25, cab: [1.5, 0.5, 1.8, -0.3, 1.05], col: [0.55, 0.05, 0.05], vmax: 21, acc: 18, wr: 0.36 },
    { n: 'Muscle car', body: [2.1, 0.75, 4.6], y0: 0.3, cab: [1.7, 0.6, 2.0, -0.45, 1.35], col: [0.08, 0.1, 0.18], vmax: 18, acc: 16, stripe: true },
    { n: 'SUV', body: [2.2, 1.0, 4.6], y0: 0.35, cab: [2.0, 0.75, 3.0, -0.2, 1.7], col: [0.2, 0.26, 0.18], vmax: 14, acc: 11, wr: 0.45 },
    { n: 'Pickup', body: [2.1, 0.7, 3.6], y0: 0.35, cab: [2.0, 0.7, 1.7, 0.7, 1.4], col: [0.55, 0.1, 0.08], vmax: 14, acc: 11, wr: 0.45 },
    { n: 'Patrulla', body: [2.0, 0.8, 4.4], y0: 0.3, cab: [1.8, 0.7, 2.3, -0.2, 1.4], col: [0.05, 0.08, 0.12], vmax: 19, acc: 16, lightbar: true },
    { n: 'Furgoneta', body: [2.2, 1.5, 4.8], y0: 0.3, cab: [2.1, 0.45, 4.6, 0, 1.85], col: [0.78, 0.78, 0.74], vmax: 12, acc: 9, wr: 0.42 },
    { n: 'Camión', body: [2.4, 1.8, 3.4], y0: 0.45, cab: [2.3, 1.1, 1.6, 1.5, 1.55], col: [0.2, 0.3, 0.42], vmax: 11, acc: 8, wr: 0.5 },
    { n: 'Clásico', body: [1.9, 0.85, 4.6], y0: 0.3, cab: [1.7, 0.7, 2.2, -0.3, 1.45], col: [0.55, 0.42, 0.18], vmax: 13, acc: 10 },
    { n: 'Hatchback', body: [1.8, 0.75, 3.7], y0: 0.3, cab: [1.6, 0.65, 2.0, -0.35, 1.35], col: [0.15, 0.4, 0.5], vmax: 16, acc: 14 },
  ];
  const carParts = {
    stripe: new BABYLON.StandardMaterial('carStripe', scene),
    redL: new BABYLON.StandardMaterial('polRed', scene),
    blueL: new BABYLON.StandardMaterial('polBlue', scene),
  };
  carParts.stripe.diffuseColor = new BABYLON.Color3(0.9, 0.85, 0.7);
  carParts.stripe.specularColor = BABYLON.Color3.Black();
  carParts.redL.emissiveColor = new BABYLON.Color3(1, 0.1, 0.08);
  carParts.redL.diffuseColor = BABYLON.Color3.Black();
  carParts.blueL.emissiveColor = new BABYLON.Color3(0.1, 0.3, 1);
  carParts.blueL.diffuseColor = BABYLON.Color3.Black();
  function makeCar(x, z, yaw, typeIdx) {
    const T = CAR_TYPES[typeIdx % CAR_TYPES.length];
    const root = new BABYLON.TransformNode('car', scene);
    const mat = pbr('car-body-' + cars.length, T.col, 0.28, 0.5);
    const [bw, bh, bl] = T.body;
    const bY = T.y0;
    part(root, 'car-body', bw, bh, bl, mat, 0, bY + bh / 2, 0);
    const [cw, ch, cl, cz, cy] = T.cab;
    part(root, 'car-cabin', cw, ch, cl, glassMat, 0, cy, cz);
    if (T.stripe) part(root, 'car-stripe', 0.5, 0.03, bl * 0.9, carParts.stripe, 0, bY + bh + 0.01, 0);
    if (T.lightbar) {
      part(root, 'car-bar', 0.35, 0.12, 0.25, carParts.redL, -0.3, cy + ch / 2 + 0.08, cz);
      part(root, 'car-bar', 0.35, 0.12, 0.25, carParts.blueL, 0.3, cy + ch / 2 + 0.08, cz);
    }
    const wr = T.wr || 0.4;
    for (const [wx, wz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const w = BABYLON.MeshBuilder.CreateCylinder('wheel', { height: 0.4, diameter: wr * 2, tessellation: 10 }, scene);
      w.rotation.z = Math.PI / 2;
      w.parent = root;
      w.position.set(wx * (bw / 2 - 0.02), wr, wz * (bl / 2 - 0.7));
      w.material = tireMat;
      cast(w);
      const rim = BABYLON.MeshBuilder.CreateCylinder('rim', { height: 0.44, diameter: wr * 1.2, tessellation: 12 }, scene);
      rim.rotation.z = Math.PI / 2;
      rim.parent = root;
      rim.position.set(wx * (bw / 2 - 0.02), wr, wz * (bl / 2 - 0.7));
      rim.material = chromeMat;
      cast(rim);
    }
    root.position.set(x, 0, z);
    root.rotation.y = yaw;
    part(root, 'car-lamp', 0.4, 0.25, 0.1, lampHeadMat, -bw * 0.3, bY + bh * 0.5, bl / 2 + 0.02);
    part(root, 'car-lamp', 0.4, 0.25, 0.1, lampHeadMat, bw * 0.3, bY + bh * 0.5, bl / 2 + 0.02);
    // defensas cromadas, luces traseras, espejos y líneas de puertas
    part(root, 'car-bump', bw * 0.95, 0.18, 0.12, chromeMat, 0, bY + 0.25, bl / 2 + 0.08);
    part(root, 'car-bump', bw * 0.95, 0.18, 0.12, chromeMat, 0, bY + 0.25, -bl / 2 - 0.08);
    part(root, 'car-tail', 0.35, 0.18, 0.1, tailMat, -bw * 0.32, bY + bh * 0.55, -bl / 2 - 0.03);
    part(root, 'car-tail', 0.35, 0.18, 0.1, tailMat, bw * 0.32, bY + bh * 0.55, -bl / 2 - 0.03);
    for (const sx of [-1, 1]) {
      part(root, 'car-mirror', 0.18, 0.15, 0.18, carDarkMat, sx * (bw / 2 + 0.12), cy - 0.1, cz + 0.6);
      part(root, 'car-seam', 0.02, bh * 0.7, 0.02, carDarkMat, sx * (bw / 2 + 0.005), bY + bh / 2, 0);
      part(root, 'car-seam', 0.02, bh * 0.7, 0.02, carDarkMat, sx * (bw / 2 + 0.005), bY + bh / 2, bl * 0.25);
    }
    const car = { root, x, z, yaw, speed: 0, type: T };
    cars.push(car);
    return car;
  }
  function enterCar(car) {
    driving = car;
    car.speed = 0;
    toast(car.type.n);
    syncPlayerVisible();
  }
  function exitCar() {
    const c = driving;
    if (!c) return;
    // baja por el lado derecho del auto, si hay sitio
    const p = pushOut(c.x + Math.cos(c.yaw) * 2.2, c.z - Math.sin(c.yaw) * 2.2, 0.4);
    P.x = clamp(p[0], -WORLD, WORLD);
    P.z = clamp(p[1], -WORLD, WORLD);
    P.y = 0; P.vy = 0; P.grounded = true;
    yaw = c.yaw;
    driving = null;
    headLight.intensity = 0;
    syncPlayerVisible();
  }
  function updateDriving(dt) {
    const c = driving;
    jumpReq = false; // no hay saltos dentro del auto
    const throttle = clamp((keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) + joy.y, -1, 1);
    const steer = clamp((keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + joy.x, -1, 1);
    const T = c.type;
    if (throttle > 0.05) c.speed = Math.min(T.vmax, c.speed + T.acc * throttle * dt);
    else if (throttle < -0.05) c.speed = Math.max(-6, c.speed + 10 * throttle * dt);
    else c.speed *= Math.max(0, 1 - 2.5 * dt); // rozamiento
    if (Math.abs(c.speed) > 0.05) c.yaw += steer * (c.speed / T.vmax) * 1.8 * dt * Math.sign(c.speed);
    const nx = c.x + Math.sin(c.yaw) * c.speed * dt;
    const nz = c.z + Math.cos(c.yaw) * c.speed * dt;
    const p = pushOut(nx, nz, 1.3);
    if (Math.hypot(p[0] - nx, p[1] - nz) > 0.01) c.speed *= 0.3; // choque contra edificio o coche
    c.x = clamp(p[0], -WORLD, WORLD);
    c.z = clamp(p[1], -WORLD, WORLD);
    c.root.position.set(c.x, 0, c.z);
    c.root.rotation.y = c.yaw;
    headLight.position.set(c.x + Math.sin(c.yaw) * 2.3, 1.0, c.z + Math.cos(c.yaw) * 2.3);
    headLight.direction.set(Math.sin(c.yaw), -0.12, Math.cos(c.yaw));
    headLight.intensity = config.quality === 'low' ? 0 : 3;
    // el jugador viaja dentro del auto
    P.x = c.x; P.z = c.z; P.y = 0; P.vy = 0; P.grounded = true;
    yaw = c.yaw;
    // atropellar zombis a velocidad
    if (Math.abs(c.speed) > 4) {
      const now = performance.now();
      for (const z of zombies) {
        if (z.dead || now - (z.carHitAt || 0) < 500) continue;
        if (Math.hypot(z.x - c.x, z.z - c.z) < 2.2) {
          z.carHitAt = now;
          z.hp -= 60;
          z.flash = 0.2;
          z.state = 'chase';
          if (z.hp <= 0) killZombie(z);
        }
      }
    }
  }

  // ---------- acciones ----------
  let camMode = 'third';
  let hurtFlash = 0;
  let runActive = false, runT0 = 0;
  let kills = 0, score = 0;
  const joy = { x: 0, y: 0 };
  const input = { run: false };
  const keys = {};

  function toast(msg) {
    if (config.toasts === false) return;
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => el.classList.remove('show'), 1600);
  }
  let dirTimer = 0;
  function showDir(rel) {
    const el = $('dmgDir');
    el.style.transform = 'rotate(' + (rel * 180) / Math.PI + 'deg)';
    el.classList.add('show');
    clearTimeout(dirTimer);
    dirTimer = setTimeout(() => el.classList.remove('show'), 1200);
  }
  function hurtPlayer(n, fromX, fromZ) {
    if (!P.alive) return;
    if (window.AZAudio) AZAudio.play('hurt');
    P.hp = Math.max(0, P.hp - n);
    hurtFlash = 1;
    if (fromX !== undefined) showDir(Math.atan2(fromX - P.x, fromZ - P.z) - yaw);
    if (P.hp <= 0) { P.alive = false; endRun('death'); setState('dead'); if (window.AZAudio) AZAudio.play('death'); }
  }
  function equippedDef() { return inventory.find((s) => s.id === equipped); }

  function attack() {
    if (P.meleeCd > 0 || !P.alive) return;
    P.meleeCd = 0.55;
    if (window.AZAudio) AZAudio.play('swing');
    P.swing = 0.25;
    alertZombies(P.x, P.z, 25);
    const stack = equippedDef();
    const dmg = stack ? ITEMS[stack.id].dmg : 8;
    if (stack && stack.dur !== null) {
      stack.dur--;
      if (stack.dur <= 0) {
        inventory.splice(inventory.indexOf(stack), 1);
        equipped = null;
        toast('El arma se ha roto');
      }
    }
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    scareNPCs(P.x, P.z, 8);
    let hit = false;
    for (const z of zombies) {
      if (z.dead) continue;
      const dx = z.x - P.x, dz = z.z - P.z;
      const d = Math.hypot(dx, dz);
      if (d > 2.4 || d < 0.001) continue;
      if ((dx * fx + dz * fz) / d < 0.5) continue; // dentro de un cono de 120°
      hit = true;
      z.hp -= dmg;
      z.flash = 0.15;
      z.state = 'chase';
      if (z.hp <= 0) killZombie(z);
    }
    if (!hit) toast('Golpe al aire');
  }

  function interact() {
    if (driving) { exitCar(); toast('Bajaste del auto'); return; }
    let nearCar = null, nd = 3.5;
    for (const c of cars) {
      const d = Math.hypot(c.x - P.x, c.z - P.z);
      if (d < nd) { nd = d; nearCar = c; }
    }
    if (nearCar) { enterCar(nearCar); toast('Conduces. INTERACTUAR para bajar.'); return; }
    let bi = null, bdi = 2.2;
    for (const it of interactables) {
      const d = Math.hypot(it.x - P.x, it.z - P.z);
      if (d < bdi) { bdi = d; bi = it; }
    }
    if (bi) { useInteractable(bi); return; }
    let nn = null, dn = 2.6;
    for (const n of npcs) {
      if (!n.h.root.isEnabled()) continue;
      const d = Math.hypot(n.x - P.x, n.z - P.z);
      if (d < dn) { dn = d; nn = n; }
    }
    if (nn) { npcInteract(nn); return; }
    let best = null, bd = 2.5;
    for (const p of pickups) {
      const d = Math.hypot(p.x - P.x, p.z - P.z);
      if (d < bd) { bd = d; best = p; }
    }
    if (!best) { toast('Nada cerca'); return; }
    const res = addItem(best.id);
    if (res !== 'ok') { toast(res === 'peso' ? 'Demasiado peso' : 'Inventario lleno'); return; }
    best.mesh.dispose();
    pickups.splice(pickups.indexOf(best), 1);
    toast('Recogido: ' + ITEMS[best.id].name);
    if (window.AZAudio) AZAudio.play('pickup');
    progress.stats.pickups++;
    checkMissions();
  }

  function useStack(stack) {
    const def = ITEMS[stack.id];
    if (!def.heal) return;
    P.hp = Math.min(100, P.hp + def.heal);
    removeOne(stack);
    toast('+' + def.heal + ' salud');
    renderInventory();
  }
  function equipStack(stack) {
    equipped = stack.id;
    toast('Equipado: ' + ITEMS[stack.id].name);
    renderInventory();
  }

  function toggleCam() {
    camMode = camMode === 'third' ? 'first' : 'third';
    $('btnCam').textContent = camMode === 'third' ? 'CÁMARA 3ª' : 'CÁMARA 1ª';
    syncPlayerVisible();
  }
  function act(a) {
    if (a === 'pause') { if (state === 'play') setState('pause'); else if (state === 'pause') setState('play'); return; }
    if (a === 'inventory') { if (state === 'play') openInventory('play'); else if (state === 'inv') setState(invReturn); return; }
    if (state !== 'play') return;
    if (a === 'jump') { if (mpMode) mpSend({ t: 'jump' }); else jumpReq = true; }
    else if (a === 'crouch') P.crouch = !P.crouch;
    else if (a === 'attack') { if (mpMode) mpSend({ t: 'fire' }); else attack(); }
    else if (a === 'interact') { if (mpMode) mpGrab(); else interact(); }
    else if (a === 'camera') toggleCam();
  }

  // ---------- estado y pantallas ----------
  const OVERLAYS = { menu: 'menu', config: 'config', pause: 'pause', inv: 'inventory', dead: 'dead', shop: 'shop' };
  function inRun() { return state === 'play' || state === 'pause' || state === 'inv' || state === 'dead' || state === 'shop'; }
  function syncPlayerVisible() {
    const lobby = lobbyView();
    human.root.setEnabled(lobby || (inRun() && camMode === 'third' && !driving));
  }
  function setLobby(on) {
    document.body.classList.toggle('lobby', on);
    cityHidden = on;
    for (const rec of blocks.values()) {
      for (const m of rec.meshes) m.setEnabled(!on && !mpMode);
      for (const c of rec.cars) c.root.setEnabled(!on && !mpMode);
    }
    pickups.forEach((p) => p.mesh.setEnabled(!on && !mpMode));
    zombies.forEach((z) => z.h.root.setEnabled(!on && !z.dead && !mpMode));
    torch.intensity = on || config.quality === 'low' ? 0 : 0.6;
  }
  // Menú, configuración, y mochila/tienda abiertas desde el lobby: se ven como lobby
  function lobbyView() {
    return state === 'menu' || state === 'config' || ((state === 'inv' || state === 'shop') && invReturn === 'menu');
  }
  function setState(s) {
    if (s === 'menu') { endRun('quit'); if (mpMode) mpLeave(); saveProgress(); }
    state = s;
    for (const id of Object.values(OVERLAYS)) $(id).classList.toggle('open', OVERLAYS[s] === id);
    $('hud').classList.toggle('open', inRun() && !lobbyView());
    joy.x = 0; joy.y = 0; input.run = false;
    for (const k in keys) keys[k] = false;
    if (s === 'inv') renderInventory();
    setLobby(lobbyView());
    syncPlayerVisible();
    if (window.AZAudio) AZAudio.mood(inRun() && !lobbyView() ? 'run' : 'menu');
  }
  function openInventory(from) { invReturn = from; setState('inv'); }

  function startRun() {
    if (!introDone) { startIntro(); return; }
    P.x = 0; P.z = 12; P.y = 0; P.vy = 0; P.hp = 100; P.alive = true; P.crouch = false; P.scale = 1;
    yaw = 0; pitch = 0.1; kills = 0; score = 0;
    for (const p of pickups) p.mesh.dispose();
    pickups.length = 0;
    for (let n = 0; n < 8; n++) spawnPickup(DROPS[n % DROPS.length]);
    for (const z of zombies) reviveZombie(z);
    driving = null;
    runActive = true;
    runT0 = performance.now();
    setState('play');
    toast('Sobrevive. Hay zombis cerca.');
  }

  function renderInventory() {
    $('invStats').textContent = 'Peso ' + invWeight().toFixed(1) + ' / ' + MAX_W + ' kg · Espacios ' + inventory.length + ' / ' + MAX_SLOTS + ' · Monedas ' + progress.coins;
    const list = $('invList');
    list.textContent = '';
    if (!inventory.length) {
      const p = document.createElement('p'); p.className = 'muted'; p.textContent = 'Inventario vacío.';
      list.appendChild(p);
      return;
    }
    const tbl = document.createElement('table');
    tbl.className = 'tbl';
    tbl.innerHTML = '<thead><tr><th>Objeto</th><th>Tipo</th><th>Peso</th><th>Estado</th><th></th></tr></thead>';
    const tb = document.createElement('tbody');
    for (const s of inventory) {
      const def = ITEMS[s.id];
      const tr = document.createElement('tr');
      if (equipped === s.id) tr.className = 'eq';
      const cell = (txt) => { const c = document.createElement('td'); c.textContent = txt; return c; };
      tr.appendChild(cell(def.name + (s.qty > 1 ? ' ×' + s.qty : '')));
      tr.appendChild(cell(def.cat));
      tr.appendChild(cell(def.w.toFixed(1) + ' kg'));
      tr.appendChild(cell(s.dur !== null ? 'Durabilidad ' + s.dur : def.rarity));
      const act = document.createElement('td');
      if (def.equip) {
        const b = document.createElement('button');
        b.textContent = equipped === s.id ? 'EQUIPADO' : 'EQUIPAR';
        b.disabled = equipped === s.id;
        b.addEventListener('click', () => equipStack(s));
        act.appendChild(b);
      }
      if (def.heal) {
        const b = document.createElement('button');
        b.textContent = 'USAR';
        b.disabled = state !== 'inv' || invReturn !== 'play';
        b.addEventListener('click', () => useStack(s));
        act.appendChild(b);
      }
      tr.appendChild(act);
      tb.appendChild(tr);
    }
    tbl.appendChild(tb);
    list.appendChild(tbl);
  }

  // ---------- entrada: joystick, mirar, botones, teclado ----------
  function bindStick(zone, knob) {
    const R = 55;
    let id = null, cx = 0, cy = 0;
    const move = (e) => {
      let dx = e.clientX - cx, dy = e.clientY - cy;
      const d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      knob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
      joy.x = dx / R;
      joy.y = -dy / R;
    };
    zone.addEventListener('pointerdown', (e) => {
      if (id !== null) return;
      id = e.pointerId;
      zone.setPointerCapture(id);
      const r = zone.getBoundingClientRect();
      cx = r.left + r.width / 2; cy = r.top + r.height / 2;
      move(e);
    });
    zone.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e); });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null; joy.x = 0; joy.y = 0;
      knob.style.transform = 'translate(0px,0px)';
    };
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);
  }
  bindStick($('stick'), $('knob'));

  let lookId = null, lastX = 0, lastY = 0;
  const lookZone = $('lookZone');
  lookZone.addEventListener('pointerdown', (e) => {
    if (lookId !== null) return;
    lookId = e.pointerId;
    lastX = e.clientX; lastY = e.clientY;
    lookZone.setPointerCapture(lookId);
  });
  lookZone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== lookId) return;
    const k = 0.0035 * config.sens;
    yaw += (e.clientX - lastX) * k;
    pitch = clamp(pitch - (e.clientY - lastY) * k * (config.invertY ? -1 : 1), -1.1, 1.1);
    lastX = e.clientX; lastY = e.clientY;
  });
  const endLook = (e) => { if (e.pointerId === lookId) lookId = null; };
  lookZone.addEventListener('pointerup', endLook);
  lookZone.addEventListener('pointercancel', endLook);

  document.querySelectorAll('[data-hold]').forEach((b) => {
    const key = b.dataset.hold;
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      input[key] = true; b.classList.add('on');
      b.setPointerCapture(e.pointerId);
    });
    const up = () => { input[key] = false; b.classList.remove('on'); };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('lostpointercapture', up);
  });
  document.querySelectorAll('[data-act]').forEach((b) => {
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      act(b.dataset.act);
    });
  });
  document.querySelectorAll('[data-go]').forEach((b) => {
    b.addEventListener('click', () => setState(b.dataset.go));
  });
  document.querySelectorAll('[data-start]').forEach((b) => {
    b.addEventListener('click', () => {
      if (mpMode) { mpSend({ t: 'respawn' }); setState('play'); } else startRun();
    });
  });
  document.querySelectorAll('[data-inv-menu]').forEach((b) => {
    b.addEventListener('click', () => openInventory('menu'));
  });
  document.querySelectorAll('[data-close-inv]').forEach((b) => {
    b.addEventListener('click', () => setState(invReturn));
  });

  window.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
    keys[e.code] = true;
    if (e.repeat) return;
    switch (e.code) {
      case 'Space': e.preventDefault(); act('jump'); break;
      case 'KeyC': act('crouch'); break;
      case 'KeyF': act('attack'); break;
      case 'KeyE': act('interact'); break;
      case 'Tab': e.preventDefault(); act('camera'); break;
      case 'KeyI': act('inventory'); break;
      case 'Escape': act('pause'); break;
      default: break;
    }
  });
  window.addEventListener('keyup', (e) => { keys[e.code] = false; });
  window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; joy.x = 0; joy.y = 0; input.run = false; });

  // ---------- INICIAR: carga 0→100 %, después bienvenida / registro / acceso ----------
  // Las cuentas son las mismas de CLONE XIT (servidor zombi-servidor, base de datos Neon).
  const API = 'https://zombi-servidor.onrender.com';
  const SESSION_KEY = 'apocalypse-zero:session';
  let session = null;
  try { session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch (e) { session = null; }
  function saveSession(s) {
    session = s;
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(s)); } catch (e) { /* ignorar */ }
  }
  function setProfileName(name) {
    const b = document.querySelector('.profile b');
    const a = document.querySelector('.profile .avatar');
    if (b) b.textContent = name;
    if (a) a.textContent = name.charAt(0).toUpperCase();
  }
  function updateProfile() {
    const s = document.querySelector('.profile span');
    if (!s) return;
    s.textContent = session && session.stats
      ? session.stats.kills + ' bajas · ' + session.stats.games + ' partidas'
      : 'Sin cuenta · sesión local';
  }
  if (session && session.name) setProfileName(session.name);
  updateProfile();

  // Estadísticas de partidas pendientes de enviar. Se usa /api/sync, que SUMA a la cuenta
  // existente sin tocar el progreso guardado de CLONE XIT (/api/save reemplaza ese bloque).
  const PENDING_KEY = 'apocalypse-zero:pending';
  let pendingStats = [];
  try { pendingStats = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]'); } catch (e) { pendingStats = []; }
  function savePending() {
    try { localStorage.setItem(PENDING_KEY, JSON.stringify(pendingStats)); } catch (e) { /* ignorar */ }
  }
  async function flushStats() {
    if (!session || !session.token || !pendingStats.length) return;
    const d = pendingStats.reduce((a, s) => ({
      kills: a.kills + s.kills, pts: a.pts + s.pts, games: a.games + s.games,
      deaths: a.deaths + s.deaths, play: a.play + s.play,
    }), { kills: 0, pts: 0, games: 0, deaths: 0, play: 0 });
    try {
      const r = await api('/api/sync', { token: session.token, d });
      pendingStats = [];
      savePending();
      if (r && r.user) {
        session.stats = { kills: r.user.kills, games: r.user.games };
        saveSession(session);
        updateProfile();
      }
    } catch (e) {
      // se conserva para reintentarlo en la siguiente partida
    }
  }
  function endRun(reason) {
    if (!runActive) return;
    runActive = false;
    pendingStats.push({
      kills, pts: score, games: 1,
      deaths: reason === 'death' ? 1 : 0,
      play: Math.round((performance.now() - runT0) / 1000),
    });
    savePending();
    flushStats();
  }

  function showFlow(id) {
    mapOpen = id === 'mapa';
    document.querySelectorAll('.flow').forEach((el) => el.classList.toggle('open', el.id === id));
  }
  async function api(path, body) {
    const r = await fetch(API + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    let data = {};
    try { data = await r.json(); } catch (e) { /* respuesta vacía */ }
    if (!r.ok) throw new Error(data.err || 'No se pudo completar la acción.');
    return data;
  }

  function startLoading() {
    showFlow('loading');
    const fill = $('lbFill'), pct = $('lbPct');
    const t0 = performance.now();
    let done = false, online = false, cur = 0;
    // el servidor gratuito de Render puede tardar en despertar: la carga espera hasta 12 s
    fetch(API + '/api/ping')
      .then((r) => { online = r.ok; })
      .catch(() => { online = false; })
      .finally(() => { done = true; });
    setTimeout(() => { done = true; }, 12000);
    const set = (v) => { fill.style.width = v + '%'; pct.textContent = Math.round(v) + '%'; };
    const timer = setInterval(() => {
      if (!done) cur = Math.min(95, Math.max(cur + 0.8, ((performance.now() - t0) / 3000) * 95));
      else cur = Math.min(100, cur + 4);
      set(cur);
      if (cur >= 100) {
        clearInterval(timer);
        setTimeout(() => afterLoading(online), 300);
      }
    }, 40);
  }
  function afterLoading(online) {
    flushStats();
    if (session && session.token) { showFlow(''); return; }
    showFlow('auth-welcome');
    if (!online) $('wMsg').textContent = 'Sin conexión con el servidor de cuentas. Puedes intentarlo más tarde.';
  }

  function enterGame(d) {
    saveSession({ token: d.token, name: d.user.n, uid: d.user.uid, stats: { kills: d.user.kills, games: d.user.games } });
    setProfileName(d.user.n);
    updateProfile();
    showFlow('');
    setState('menu');
  }
  async function doRegister() {
    const name = $('rName').value.trim();
    const email = $('rEmail').value.trim().toLowerCase();
    const pw = $('rPw').value;
    const pw2 = $('rPw2').value;
    if (!name || !email || !pw) { $('rMsg').textContent = 'Rellena todos los campos.'; return; }
    if (pw !== pw2) { $('rMsg').textContent = 'Las contraseñas no coinciden.'; return; }
    $('rMsg').textContent = 'Creando cuenta...';
    try {
      enterGame(await api('/api/register', { name, email, pw }));
    } catch (e) {
      $('rMsg').textContent = e.message;
    }
  }
  async function doLogin() {
    const email = $('lEmail').value.trim().toLowerCase();
    const pw = $('lPw').value;
    if (!email || !pw) { $('lMsg').textContent = 'Escribe tu correo y contraseña.'; return; }
    $('lMsg').textContent = 'Entrando...';
    try {
      enterGame(await api('/api/login', { name: email, pw }));
    } catch (e) {
      $('lMsg').textContent = e.message;
    }
  }

  document.querySelectorAll('[data-flow-go]').forEach((b) => {
    b.addEventListener('click', () => showFlow(b.dataset.flowGo));
  });
  document.querySelector('[data-flow-start]').addEventListener('click', () => {
    if (session && session.token) startRun(); else showFlow('auth-welcome');
  });
  $('rSubmit').addEventListener('click', doRegister);
  $('lSubmit').addEventListener('click', doLogin);
  $('lForgot').addEventListener('click', () => { $('lMsg').textContent = 'Recuperación de contraseña: pendiente.'; });

  // ---------- CLASIFICACIÓN: datos reales del servidor de cuentas (/api/top) ----------
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  let rankField = 'kills';
  async function loadRank() {
    const list = $('rankList');
    list.textContent = 'Cargando clasificación...';
    try {
      const r = await fetch(API + '/api/top?f=' + rankField);
      let data = {};
      try { data = await r.json(); } catch (e) { /* respuesta vacía */ }
      if (!r.ok) throw new Error(data.err || 'No se pudo cargar.');
      list.textContent = '';
      if (!data.list || !data.list.length) { list.textContent = 'Aún no hay jugadores en la clasificación.'; return; }
      const me = session && session.name ? session.name.toLowerCase() : null;
      const tbl = document.createElement('table');
      tbl.className = 'tbl';
      tbl.innerHTML = '<thead><tr><th>#</th><th>Jugador</th><th>ID</th><th>Valor</th></tr></thead>';
      const tb = document.createElement('tbody');
      data.list.forEach((p, i) => {
        const tr = document.createElement('tr');
        if (me && p.n.toLowerCase() === me) tr.className = 'me';
        for (const t of [String(i + 1), p.n, 'ID ' + p.uid, String(p[rankField] || 0)]) {
          const c = document.createElement('td'); c.textContent = t; tr.appendChild(c);
        }
        tb.appendChild(tr);
      });
      tbl.appendChild(tb);
      list.appendChild(tbl);
    } catch (e) {
      list.textContent = 'Sin conexión con el servidor de cuentas. Inténtalo de nuevo.';
    }
  }
  document.querySelectorAll('[data-rank]').forEach((b) => {
    b.addEventListener('click', () => { showFlow('ranking'); loadRank(); });
  });
  document.querySelectorAll('[data-rank-field]').forEach((b) => {
    b.addEventListener('click', () => {
      rankField = b.dataset.rankField;
      document.querySelectorAll('[data-rank-field]').forEach((x) => x.classList.toggle('on', x === b));
      loadRank();
    });
  });
  document.querySelectorAll('[data-flow-close]').forEach((b) => {
    b.addEventListener('click', () => showFlow(''));
  });

  // ---------- PERFIL, AMIGOS, MAPA, y pantallas pendientes ----------
  let mapOpen = false;
  const ID_DIGITS = (v) => String(v || '').replace(/\D/g, '');
  const kv = (label, value) => {
    const row = el('div', 'kv');
    row.append(el('span', null, label), el('b', null, String(value)));
    return row;
  };
  const needLogin = (msgId) => {
    $(msgId).textContent = session && session.token ? '' : 'Inicia sesión para usar esta función.';
    return !(session && session.token);
  };

  // PERFIL
  // ---------- perfil y estadísticas (datos reales: /api/player + progreso local) ----------
  let pfPlayer = null;   // último jugador cargado (propio o consultado)
  let pfRel = 'self';
  let stTab = 'general';

  async function loadPlayer(uid) {
    const d = await api('/api/player', { token: session.token, uid });
    pfPlayer = d.player; pfRel = d.rel;
    return d;
  }
  const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '—');
  function pfStat(label, value) {
    const box = el('div', 'pf-stat');
    box.append(el('b', null, value == null ? '—' : String(value)), el('span', null, label));
    return box;
  }
  function renderProfile(p, rel) {
    const body = $('pfBody');
    body.textContent = '';
    const head = el('div', 'pf-head');
    const av = el('div', 'pf-av', (p.n || '?').charAt(0).toUpperCase());
    const info = el('div', 'pf-info');
    info.append(el('div', 'pf-name', p.n || 'Jugador'), el('div', 'pf-id', 'ID ' + (p.uid || '—')), el('div', 'pf-clan', 'Clan: ' + (p.clan || '—')));
    head.append(av, info);
    const row1 = el('div', 'pf-row3');
    row1.append(pfStat('Bajas', p.kills), pfStat('Partidas', p.games), pfStat('Precisión', pct(p.hits || 0, p.shots || 0)));
    const row2 = el('div', 'pf-row3');
    row2.append(pfStat('Puntos', p.pts), pfStat('Muertes', p.deaths || 0), pfStat('Mejor ronda', p.best));
    body.append(head, row1, row2);
    $('pfMsg').textContent = rel === 'self' ? '' : 'Relación: ' + ({
      friends: 'amigos', sent: 'solicitud enviada', received: 'te envió una solicitud', none: 'sin relación',
    }[rel] || rel);
  }
  async function showProfile(uid) {
    if (needLogin('pfMsg')) return;
    if (!uid) { $('pfBody').textContent = ''; $('pfMsg').textContent = 'Vuelve a iniciar sesión para ver tu ID.'; return; }
    $('pfMsg').textContent = 'Cargando...';
    try {
      const d = await loadPlayer(uid);
      renderProfile(d.player, d.rel);
    } catch (e) {
      $('pfMsg').textContent = e.message;
    }
  }

  // radar: 5 ejes calculados con datos reales; los topes son solo para escalar el dibujo
  const RADAR = [
    { k: 'BAJAS', cap: 100, get: (p) => p.kills || 0, fmt: (p) => (p.kills || 0) + ' bajas' },
    { k: 'PRECISIÓN', cap: 100, get: (p) => (p.shots ? (p.hits / p.shots) * 100 : 0), fmt: (p) => pct(p.hits || 0, p.shots || 0) },
    { k: 'PARTIDAS', cap: 50, get: (p) => p.games || 0, fmt: (p) => (p.games || 0) + ' partidas' },
    { k: 'PUNTOS', cap: 5000, get: (p) => p.pts || 0, fmt: (p) => (p.pts || 0) + ' pts' },
    { k: 'SUPERVIVENCIA', cap: 1, get: (p) => (p.games ? Math.max(0, 1 - (p.deaths || 0) / p.games) : 0),
      fmt: (p) => (p.games ? Math.round(Math.max(0, 1 - (p.deaths || 0) / p.games) * 100) + '%' : '—') },
  ];
  function radarSvg(p) {
    const cx = 160, cy = 128, R = 80;
    const pt = (i, f) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
      return [cx + Math.cos(a) * R * f, cy + Math.sin(a) * R * f];
    };
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 320 256');
    svg.setAttribute('class', 'st-radar');
    const add = (tag, attrs, parent) => {
      const n = document.createElementNS(NS, tag);
      for (const k in attrs) n.setAttribute(k, attrs[k]);
      (parent || svg).appendChild(n);
      return n;
    };
    for (const lv of [0.25, 0.5, 0.75, 1]) {
      const ring = [0, 1, 2, 3, 4].map((i) => pt(i, lv).join(',')).join(' ');
      add('polygon', { points: ring, fill: 'none', stroke: 'rgba(255,255,255,.25)', 'stroke-width': 1 });
    }
    for (let i = 0; i < 5; i++) {
      const [x, y] = pt(i, 1);
      add('line', { x1: cx, y1: cy, x2: x, y2: y, stroke: 'rgba(255,255,255,.25)', 'stroke-width': 1 });
    }
    const vals = RADAR.map((ax) => clamp(ax.get(p) / ax.cap, 0, 1));
    const shape = vals.map((v, i) => pt(i, v).join(',')).join(' ');
    add('polygon', { points: shape, fill: 'rgba(255,255,255,.18)', stroke: '#fff', 'stroke-width': 2 });
    RADAR.forEach((ax, i) => {
      const [lx, ly] = pt(i, 1.34);
      const t = add('text', { x: lx, y: ly, 'text-anchor': 'middle', 'dominant-baseline': 'middle' });
      t.textContent = ax.k;
      const v = add('text', { x: lx, y: ly + 14, 'text-anchor': 'middle', 'dominant-baseline': 'middle', class: 'val' });
      v.textContent = ax.fmt(p);
    });
    return svg;
  }
  const ICON = (id) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('fill', 'currentColor');
    const u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    u.setAttribute('href', '#' + id);
    s.appendChild(u);
    return s;
  };
  function renderStatsGeneral(p) {
    const panel = $('stPanel');
    panel.textContent = '';
    const grid = el('div', 'st-grid');
    grid.appendChild(radarSvg(p));
    const rows = el('div', 'st-rows');
    const kd = (p.kills || 0) / Math.max(p.deaths || 0, 1);
    const items = [
      ['i-bolt', 'PARTIDAS JUGADAS', p.games || 0],
      ['i-trophy', 'VICTORIAS', '—'],
      ['i-bolt', 'ELIMINACIONES', p.kills || 0],
    ];
    for (const [ic, label, val] of items) {
      const r = el('div', 'st-row');
      r.append(ICON(ic), el('span', null, label), el('b', null, String(val)));
      rows.appendChild(r);
    }
    const kr = el('div', 'st-row');
    kr.append(ICON('i-bolt'), el('span', null, 'K/D'), el('b', 'st-kd', kd.toFixed(2)));
    rows.appendChild(kr);
    grid.appendChild(rows);
    panel.appendChild(grid);
    if (!p.games) {
      panel.appendChild(el('div', 'st-empty', 'AÚN NO HAY ESTADÍSTICAS'));
    }
    $('stFav').textContent = '';
    if (p.games) $('stFav').append(ICON('i-trophy'), el('div', null, '—'));
    else $('stFav').append(el('div', null, 'SIN DATOS'));
  }
  function renderStatsLogros() {
    const panel = $('stPanel');
    panel.textContent = '';
    const list = el('div', 'st-list');
    for (const m of MISSIONS) {
      const it = el('div', 'it');
      const done = !!progress.done[m.id];
      it.append(el('span', null, m.text), el('b', null, (done ? 'Completada' : Math.min(m.get(), m.goal) + ' / ' + m.goal)));
      list.appendChild(it);
    }
    panel.appendChild(list);
    $('stFav').textContent = '';
    $('stFav').append(el('div', null, 'Logros locales de este dispositivo'));
  }
  function renderStatsDetalles(p) {
    const panel = $('stPanel');
    panel.textContent = '';
    const list = el('div', 'st-list');
    const rows = [
      ['Jugador', p.n], ['ID', p.uid], ['Clan', p.clan || '—'], ['Bajas', p.kills], ['Muertes', p.deaths || 0],
      ['Partidas', p.games], ['Puntos', p.pts], ['Mejor ronda', p.best], ['Disparos', p.shots || 0],
      ['Aciertos', p.hits || 0], ['Precisión', pct(p.hits || 0, p.shots || 0)],
    ];
    for (const [k, v] of rows) {
      const it = el('div', 'it');
      it.append(el('span', null, k), el('b', null, v == null ? '—' : String(v)));
      list.appendChild(it);
    }
    panel.appendChild(list);
    $('stFav').textContent = '';
    $('stFav').append(el('div', null, 'Datos de la cuenta'));
  }
  function renderStats() {
    const p = pfPlayer;
    if (!p) return;
    if (stTab === 'general') renderStatsGeneral(p);
    else if (stTab === 'logros') renderStatsLogros();
    else renderStatsDetalles(p);
    document.querySelectorAll('[data-st]').forEach((b) => b.classList.toggle('on', b.dataset.st === stTab));
  }
  async function openStats() {
    if (needLogin('stMsg')) return;
    showFlow('estadisticas');
    $('stMsg').textContent = 'Cargando...';
    try {
      const d = await loadPlayer(session.uid);
      $('stMsg').textContent = '';
      renderStats();
    } catch (e) {
      $('stMsg').textContent = e.message;
    }
  }
  document.querySelectorAll('[data-st]').forEach((b) => {
    b.addEventListener('click', () => { stTab = b.dataset.st; renderStats(); });
  });
  document.querySelectorAll('[data-open-stats]').forEach((b) => {
    b.addEventListener('click', () => { openStats(); });
  });
  $('pfSearch').addEventListener('click', () => showProfile(ID_DIGITS($('pfId').value)));
  document.querySelectorAll('[data-open-profile]').forEach((b) => {
    b.addEventListener('click', () => {
      showFlow('perfil');
      showProfile(session && session.uid);
    });
  });

  // AMIGOS (solicitudes reales en el servidor de cuentas)
  function personRow(p, actions) {
    const row = el('div', 'rk-row');
    const name = el('div', 'rk-name');
    name.appendChild(el('b', null, p.n));
    name.appendChild(el('span', null, 'ID ' + p.uid));
    const box = el('div');
    actions.forEach(([label, fn]) => {
      const b = el('button', 'sc-act', label);
      b.addEventListener('click', fn);
      box.appendChild(b);
    });
    row.append(el('div', 'rk-av', p.n.charAt(0).toUpperCase()), name, box);
    row.style.gridTemplateColumns = '38px 1fr auto';
    return row;
  }
  async function loadFriends() {
    if (needLogin('amMsg')) return;
    try {
      const d = await api('/api/friends', { token: session.token });
      const fill = (id, list, actions, empty) => {
        const box = $(id);
        box.textContent = '';
        if (!list.length) { box.appendChild(el('p', 'rk-note', empty)); return; }
        list.forEach((p) => box.appendChild(personRow(p, actions(p))));
      };
      const respond = async (p, accept) => {
        try { await api('/api/friend/respond', { token: session.token, uid: p.uid, accept }); } catch (e) { $('amMsg').textContent = e.message; }
        loadFriends();
      };
      const remove = async (p) => {
        try { await api('/api/friend/remove', { token: session.token, uid: p.uid }); } catch (e) { $('amMsg').textContent = e.message; }
        loadFriends();
      };
      fill('amIn', d.incoming, (p) => [['ACEPTAR', () => respond(p, true)], ['RECHAZAR', () => respond(p, false)]], 'Ninguna.');
      fill('amOut', d.outgoing, (p) => [['CANCELAR', () => remove(p)]], 'Ninguna.');
      fill('amList', d.friends, (p) => [['ELIMINAR', () => remove(p)]], 'Aún no tienes amigos agregados.');
      $('amMsg').textContent = '';
    } catch (e) {
      $('amMsg').textContent = e.message;
    }
  }
  $('amAdd').addEventListener('click', async () => {
    if (needLogin('amMsg')) return;
    const uid = ID_DIGITS($('amId').value);
    if (!uid) { $('amMsg').textContent = 'Escribe el ID del jugador.'; return; }
    try {
      const d = await api('/api/friend/request', { token: session.token, uid });
      $('amMsg').textContent = d.rel === 'friends' ? 'Ahora son amigos.' : 'Solicitud enviada.';
      $('amId').value = '';
      loadFriends();
    } catch (e) {
      $('amMsg').textContent = e.message;
    }
  });
  document.querySelectorAll('[data-open-friends]').forEach((b) => {
    b.addEventListener('click', () => { showFlow('amigos'); loadFriends(); });
  });

  // MAPA (ciudad actual, en vivo)
  const mapCanvas = $('mapCanvas');
  const mctx = mapCanvas.getContext('2d');
  let mapZoom = 1, mapCx = 0, mapCz = 0;
  function drawMap() {
    const S = mapCanvas.width;
    const span = 900 / mapZoom; // metros que cabe en el minimapa
    const k = S / span;
    const X = (x) => (x - mapCx) * k + S / 2;
    const Y = (z) => (z - mapCz) * k + S / 2;
    mctx.fillStyle = '#0b0c0a';
    mctx.fillRect(0, 0, S, S);
    // calles y líneas centrales (solo las que caen en la vista)
    const kx0 = Math.floor((mapCx - span / 2) / BLOCK) - 1, kx1 = Math.ceil((mapCx + span / 2) / BLOCK) + 1;
    const kz0 = Math.floor((mapCz - span / 2) / BLOCK) - 1, kz1 = Math.ceil((mapCz + span / 2) / BLOCK) + 1;
    mctx.fillStyle = '#26282a';
    for (let c = kx0; c <= kx1; c++) mctx.fillRect(X(c * BLOCK + 17 - 7), 0, 14 * k, S);
    for (let c = kz0; c <= kz1; c++) mctx.fillRect(0, Y(c * BLOCK + 17 - 7), S, 14 * k);
    mctx.fillStyle = '#5d5a46';
    for (let c = kx0; c <= kx1; c++) mctx.fillRect(X(c * BLOCK + 17) - 1, 0, 2, S);
    for (let c = kz0; c <= kz1; c++) mctx.fillRect(0, Y(c * BLOCK + 17) - 1, S, 2);
    // edificios (grandes, con borde) y árboles (puntos verdes)
    for (const b of colliders) {
      const w = b.x1 - b.x0, d = b.z1 - b.z0;
      if (w > 6 || d > 6) {
        const x = X(b.x0), y = Y(b.z0), ww = w * k, hh = d * k;
        mctx.fillStyle = '#3d3f44';
        mctx.fillRect(x, y, ww, hh);
        mctx.strokeStyle = '#6a6e76';
        mctx.lineWidth = 1;
        mctx.strokeRect(x + 0.5, y + 0.5, ww - 1, hh - 1);
      } else if (w <= 2 && d <= 2) {
        mctx.fillStyle = '#2c4628';
        mctx.beginPath();
        mctx.arc(X((b.x0 + b.x1) / 2), Y((b.z0 + b.z1) / 2), 2.2, 0, Math.PI * 2);
        mctx.fill();
      }
    }
    // coches
    mctx.fillStyle = '#8a8a8a';
    for (const c of cars) mctx.fillRect(X(c.x) - 4, Y(c.z) - 2, 8, 4);
    // objetos
    mctx.fillStyle = '#e8e0a0';
    for (const p of pickups) mctx.fillRect(X(p.x) - 2.5, Y(p.z) - 2.5, 5, 5);
    if (inRun()) {
      // zombis vivos
      for (const z of zombies) {
        if (z.dead) continue;
        const zx = X(z.x), zy = Y(z.z);
        mctx.fillStyle = '#000';
        mctx.beginPath();
        mctx.arc(zx, zy, 4.5, 0, Math.PI * 2);
        mctx.fill();
        mctx.fillStyle = '#ff3b3b';
        mctx.beginPath();
        mctx.arc(zx, zy, 3.2, 0, Math.PI * 2);
        mctx.fill();
      }
      // jugador: flecha que apunta hacia donde mira
      const px = X(P.x), py = Y(P.z);
      const fx = Math.sin(yaw), fy = Math.cos(yaw), L = 11, Wd = 6;
      mctx.beginPath();
      mctx.moveTo(px + fx * L, py + fy * L);
      mctx.lineTo(px - fy * Wd - fx * L * 0.4, py + fx * Wd - fy * L * 0.4);
      mctx.lineTo(px + fy * Wd - fx * L * 0.4, py - fx * Wd - fy * L * 0.4);
      mctx.closePath();
      mctx.fillStyle = '#ffffff';
      mctx.fill();
      mctx.strokeStyle = '#000';
      mctx.lineWidth = 1.5;
      mctx.stroke();
    }
  }
  document.querySelectorAll('[data-open-map]').forEach((b) => {
    b.addEventListener('click', () => {
      if (inRun()) { mapCx = P.x; mapCz = P.z; }
      showFlow('mapa');
    });
  });
  $('mapZoomIn').addEventListener('click', () => { mapZoom = Math.min(6, mapZoom * 1.5); });
  $('mapZoomOut').addEventListener('click', () => { mapZoom = Math.max(0.5, mapZoom / 1.5); });
  $('mapCenter').addEventListener('click', () => {
    mapCx = inRun() ? P.x : 0;
    mapCz = inRun() ? P.z : 0;
  });

  // Pantallas pendientes: explican qué falta, sin botones decorativos
  const PENDING_INFO = {
    MULTIJUGADOR: ['Multijugador', 'Partidas online con otros jugadores. Necesita sincronizar posiciones en tiempo real con el servidor (WebSocket). Pendiente de conectar.'],
    EVENTOS: ['Eventos', 'Eventos mundiales, invasiones y suministros con cuenta regresiva. Pendiente de crear en el servidor.'],
    MISIONES: ['Misiones', 'Misiones principales, diarias y semanales con recompensas. Pendiente de crear.'],
  };
  document.querySelectorAll('[data-pending]').forEach((b) => {
    b.addEventListener('click', () => {
      const info = PENDING_INFO[b.dataset.pending] || [b.dataset.pending, 'Pendiente.'];
      $('pdTitle').textContent = info[0].toUpperCase();
      $('pdText').textContent = info[1];
      showFlow('pendiente');
    });
  });

  // ---------- configuración ----------
  $('qualitySel').value = config.quality;
  $('qualitySel').addEventListener('change', (e) => {
    config.quality = e.target.value; saveConfig();
    $('cfgNote').textContent = 'Calidad guardada. Se aplica al reabrir la app.';
  });
  $('sensRange').value = String(config.sens);
  $('charSel').value = config.character || 'hombre';
  $('charSel').addEventListener('change', (e) => { config.character = e.target.value; saveConfig(); buildPlayerModel(config.character); });
  $('sensRange').addEventListener('input', (e) => { config.sens = Number(e.target.value); saveConfig(); });

  // ---------- bucle principal ----------
  function updatePlayer(dt) {
    let kx = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + joy.x;
    let ky = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) + joy.y;
    const m = Math.hypot(kx, ky);
    if (m > 1) { kx /= m; ky /= m; }
    const moving = m > 0.05;
    const run = (keys.ShiftLeft || input.run) && !P.crouch && moving && P.alive;
    const sp = P.crouch ? 1.8 : run ? 6.5 : 3.8;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const wx = rx * kx + fx * ky, wz = rz * kx + fz * ky;
    if (moving && P.alive) {
      const p = pushOut(P.x + wx * sp * dt, P.z + wz * sp * dt, 0.4);
      P.x = clamp(p[0], -WORLD, WORLD);
      P.z = clamp(p[1], -WORLD, WORLD);
    }
    if (jumpReq && P.grounded && P.alive) { P.vy = 7; P.grounded = false; }
    jumpReq = false;
    P.vy -= 20 * dt;
    P.y += P.vy * dt;
    if (P.y <= 0) { P.y = 0; P.vy = 0; P.grounded = true; }

    P.scale += ((P.crouch ? 0.6 : 1) - P.scale) * Math.min(1, dt * 10);
    if (moving && P.grounded) P.t += dt * sp * 2.2;
    animateHuman(human, P.t, moving && P.grounded ? (run ? 1 : 0.7) : 0, false);
    if (P.swing > 0) { human.armR.rotation.x = -2.2; P.swing -= dt; }

    human.root.position.set(P.x, P.y, P.z);
    human.root.rotation.y = yaw;
    human.root.scaling.y = P.scale;
    batMesh.setEnabled(!!equippedDef());
  }

  function updateCamera() {
    if (state === 'intro') {
      const f = clamp((performance.now() - introT0) / INTRO_DUR, 0, 1);
      const pose = introPose(f);
      cam.position.set(pose.p[0], pose.p[1], pose.p[2]);
      cam.setTarget(new BABYLON.Vector3(pose.l[0], pose.l[1], pose.l[2]));
      updateIntroCaption(f);
      if (f >= 1) endIntro();
      return;
    }
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const dx = Math.sin(yaw) * cp, dy = sp, dz = Math.cos(yaw) * cp;
    if (!inRun()) {
      // lobby: el personaje queda centrado, de frente a la cámara, girando despacio
      human.root.position.set(0, 0, 0);
      human.root.rotation.y = Math.sin(performance.now() / 4000) * 0.5;
      human.root.scaling.y = 1;
      animateHuman(human, 0, 0, false);
      cam.position.set(0, 1.45, -4.6);
      cam.setTarget(new BABYLON.Vector3(0, 1.0, 0));
      return;
    }
    if (camMode === 'first') {
      const eyeH = P.crouch ? 1.0 : 1.6;
      const eye = new BABYLON.Vector3(P.x, P.y + eyeH * P.scale, P.z);
      cam.position.copyFrom(eye);
      cam.setTarget(eye.add(new BABYLON.Vector3(dx, dy, dz)));
    } else {
      const pivot = new BABYLON.Vector3(P.x, P.y + 1.4 * P.scale, P.z);
      const pos = pivot.subtract(new BABYLON.Vector3(dx, dy, dz).scale(4.2));
      if (pos.y < 0.3) pos.y = 0.3;
      cam.position.copyFrom(pos);
      cam.setTarget(pivot);
    }
  }

  const cam = new BABYLON.FreeCamera('cam', new BABYLON.Vector3(0, 10, -40), scene);
  cam.inputs.clear();
  cam.minZ = 0.05;
  // distancia de dibujado según calidad (más lejos en gama alta)
  cam.maxZ = config.quality === 'high' ? 420 : config.quality === 'medium' ? 320 : 220;
  cam.fov = 0.95;
  if (config.quality === 'high') {
    try {
      const pipe = new BABYLON.DefaultRenderingPipeline('pipe', true, scene, [cam]);
      pipe.fxaaEnabled = true;
      pipe.bloomEnabled = true;
      pipe.bloomThreshold = 0.75;
      pipe.bloomWeight = 0.35;
      pipe.imageProcessingEnabled = true;
      pipe.imageProcessing.contrast = 1.15;
      pipe.imageProcessing.vignetteEnabled = true;
      pipe.imageProcessing.vignetteWeight = 2.2;
    } catch (e) { /* este dispositivo no soporta el postprocesado */ }
  }

  // focos: dos luces que siguen a los faroles más cercanos (cambian de sitio, no de número)
  const lampLights = [
    new BABYLON.PointLight('lampA', new BABYLON.Vector3(0, 6, 0), scene),
    new BABYLON.PointLight('lampB', new BABYLON.Vector3(0, 6, 0), scene),
  ];
  for (const L of lampLights) { L.diffuse = new BABYLON.Color3(1, 0.8, 0.5); L.intensity = 0; L.range = 16; }
  // faros del auto que conduces (intensidad 0 cuando no conduces)
  const headLight = new BABYLON.SpotLight('headL', new BABYLON.Vector3(0, 1, 0), new BABYLON.Vector3(0, 0, 1), Math.PI / 4.5, 6, scene);
  headLight.diffuse = new BABYLON.Color3(1, 0.97, 0.85);
  headLight.intensity = 0;
  function updateLamps() {
    let a = null, da = 1e9, b = null, db = 1e9;
    for (const l of lamps) {
      const d = Math.hypot(l.x - P.x, l.z - P.z);
      if (d < da) { b = a; db = da; a = l; da = d; } else if (d < db) { b = l; db = d; }
    }
    const near = [a, b];
    for (let n = 0; n < 2; n++) {
      const L = lampLights[n], l = near[n];
      if (!l) continue;
      L.position.set(l.x, 6.2, l.z);
      // parpadeo ocasional, como en un barrio abandonado
      const flick = Math.random() < 0.004 ? 0.05 : 0.85 + Math.sin(performance.now() / 120 + n * 3) * 0.08;
      L.intensity = config.quality === 'low' ? 0 : flick * 1.2;
    }
  }

  // ---------- MULTIJUGADOR: el servidor manda (posiciones, zombis, objetos) ----------
  let mpMode = false, mpWs = null, myId = null, mpRoomCode = '', mpIsHost = false, mpLastSend = 0, mpPublishTimer = null;
  let mpState = null;
  const mpPlayers = new Map(), mpZombies = new Map(), mpOthers = new Map(), mpPickupMeshes = new Map(), mpMeshes = [];
  const mpHud = { weapon: 'Pistola' };
  const mpInput = { mx: 0, mz: 0, run: 0, moving: false };
  const WS_URL = API.replace('https://', 'wss://');
  const WNAME = { p: 'Pistola', s: 'Escopeta', r: 'Rifle' };
  const mpZMat = pbr('mpz', ZTYPES.normal.color, 0.7);
  function mpSend(obj) { if (mpWs && mpWs.readyState === 1) mpWs.send(JSON.stringify(obj)); }
  function mpSetMsg(t) { const el = $('mpMsg'); if (el) el.textContent = t; }
  function mpPost(path, body) {
    return fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
  }
  function mpPublish() {
    if (!mpIsHost || !mpRoomCode) return;
    const who = session && session.name ? session.name : 'Invitado';
    mpPost('/api/rooms/publish', { code: mpRoomCode, name: 'Sala de ' + who, host: who, players: Math.max(1, mpPlayers.size), max: 8 });
  }
  function mpBuildWorld(obs) {
    colliders.length = 0;
    lamps.length = 0;
    lampLights[0].intensity = 0;
    lampLights[1].intensity = 0;
    const g = BABYLON.MeshBuilder.CreateGround('mpGround', { width: 240, height: 240 }, scene);
    g.position.set(120, 0, 120);
    g.material = M.ground;
    mpMeshes.push(g);
    const facade = facadeMat(0.75);
    for (const o of obs) {
      let mat = M.concrete;
      if (o.k === 'car' || o.k === 'hel') mat = M.car;
      else if (o.k === 'tre') mat = M.leaves;
      else if (o.k === 'lam') mat = poleMat;
      else if (o.k === 'bld' || o.k === 'hou' || o.k === 'hos' || o.k === 'bar' || o.k === 'chn' || o.k === 'twr') mat = facade;
      const b = BABYLON.MeshBuilder.CreateBox('mp' + o.k, { width: o.w, height: o.h, depth: o.d }, scene);
      b.position.set(o.x, o.h / 2, o.z);
      b.material = mat;
      mpMeshes.push(b);
      addCollider(o.x, o.z, o.w, o.d);
    }
  }
  function mpZombieHuman() {
    const h = buildHuman('mpz', { cloth: M.cloth, pants: M.pants, skin: mpZMat, arm: mpZMat });
    decorateZombie(h);
    h.armL.rotation.x = -1.2;
    h.armR.rotation.x = -1.2;
    return h;
  }
  function mpApplyState(m) {
    mpState = m;
    mpPlayers.clear();
    const ids = new Set();
    for (const p of m.ps) {
      const id = p[0];
      mpPlayers.set(id, p);
      if (id === myId) continue;
      ids.add(id);
      let h = mpOthers.get(id);
      if (!h) {
        h = buildHuman('mpp', { cloth: M.cloth, pants: M.pants, skin: M.skin, arm: M.cloth });
        mpOthers.set(id, h);
      }
      h.root.position.set(p[1], p[3], p[2]);
      h.root.rotation.y = p[5];
      h.root.setEnabled(!!p[8]);
    }
    for (const [id, h] of mpOthers) {
      if (!ids.has(id)) { h.root.dispose(); mpOthers.delete(id); }
    }
    const zids = new Set();
    for (const z of m.zs) {
      zids.add(z[0]);
      let h = mpZombies.get(z[0]);
      if (!h) { h = mpZombieHuman(); mpZombies.set(z[0], h); }
      h.root.position.set(z[1], 0, z[2]);
    }
    for (const [id, h] of mpZombies) {
      if (!zids.has(id)) { h.root.dispose(); mpZombies.delete(id); }
    }
    const pids = new Set();
    for (const q of m.pk) {
      pids.add(q[0]);
      let mesh = mpPickupMeshes.get(q[0]);
      if (!mesh) {
        mesh = BABYLON.MeshBuilder.CreateBox('mpk', { size: 0.4 }, scene);
        mesh.material = M.pickup;
        mpPickupMeshes.set(q[0], mesh);
      }
      mesh.position.set(q[1], 0.2, q[2]);
    }
    for (const [id, mesh] of mpPickupMeshes) {
      if (!pids.has(id)) { mesh.dispose(); mpPickupMeshes.delete(id); }
    }
    for (const e of m.ev || []) {
      if (e.e === 'wave') toast('Oleada ' + e.n);
      else if (e.e === 'next') toast('Siguiente oleada en ' + e.s + ' s');
      else if (e.e === 'zk' && e.by === myId) toast('Zombi eliminado');
      else if (e.e === 'got' && e.i === myId) toast(['Munición', 'Salud', 'Dinero'][e.k] + ' recogida');
      else if (e.e === 'ph' && e.i === myId) { showDir(Math.atan2(e.x - P.x, e.z - P.z) - yaw); hurtFlash = 1; }
    }
  }
  function mpUpdate(dt) {
    let kx = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + joy.x;
    let ky = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) + joy.y;
    const len = Math.hypot(kx, ky);
    if (len > 1) { kx /= len; ky /= len; }
    const moving = state === 'play' && len > 0.05;
    const fx = Math.sin(yaw), fz = Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
    mpInput.mx = moving ? rx * kx + fx * ky : 0;
    mpInput.mz = moving ? rz * kx + fz * ky : 0;
    mpInput.run = moving && (keys.ShiftLeft || input.run) ? 1 : 0;
    mpInput.moving = moving;
    const now = performance.now();
    if (now - mpLastSend > 50) {
      mpLastSend = now;
      mpSend({ t: 'input', mx: mpInput.mx, mz: mpInput.mz, a: yaw, run: mpInput.run });
    }
    const me = mpPlayers.get(myId);
    if (me) {
      P.x = me[1]; P.z = me[2]; P.y = me[3]; P.hp = me[4]; P.alive = !!me[8];
      mpHud.weapon = (WNAME[me[9]] || 'Pistola') + ' · ' + me[10];
      if (!P.alive && state === 'play') setState('dead');
    }
    if (moving) P.t += dt * 8;
    human.root.position.set(P.x, P.y, P.z);
    human.root.rotation.y = yaw;
    animateHuman(human, P.t, moving ? 0.7 : 0, false);
  }
  function mpGrab() {
    if (!mpState) return;
    let best = null, bd = 3;
    for (const q of mpState.pk) {
      const d = Math.hypot(q[1] - P.x, q[2] - P.z);
      if (d < bd) { bd = d; best = q; }
    }
    if (best) mpSend({ t: 'grab', i: best[0] }); else toast('Nada cerca');
  }
  function mpLeave() {
    const wasMp = mpMode;
    if (mpIsHost && mpRoomCode) mpPost('/api/rooms/close', { code: mpRoomCode });
    const ws = mpWs;
    mpWs = null;
    if (ws) ws.close();
    clearInterval(mpPublishTimer);
    mpPublishTimer = null;
    mpMode = false; myId = null; mpRoomCode = ''; mpIsHost = false; mpState = null;
    for (const m of mpMeshes) m.dispose();
    mpMeshes.length = 0;
    for (const h of mpZombies.values()) h.root.dispose();
    mpZombies.clear();
    for (const h of mpOthers.values()) h.root.dispose();
    mpOthers.clear();
    for (const m of mpPickupMeshes.values()) m.dispose();
    mpPickupMeshes.clear();
    mpPlayers.clear();
    if (wasMp) streamFull();
  }
  function mpConnect(code, map, host) {
    mpLeave();
    mpRoomCode = code;
    mpIsHost = host;
    mpSetMsg('Conectando...');
    const ws = new WebSocket(WS_URL);
    mpWs = ws;
    ws.onopen = () => mpSend({ t: 'join', room: code, map, prof: { own: ['pistol'], am: { pistol: 48 }, w: 'pistol' } });
    ws.onmessage = (ev) => {
      let m = null;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.t === 'welcome') {
        myId = m.id;
      } else if (m.t === 'full') {
        mpLeave();
        showFlow('multi');
        mpSetMsg('La sala está llena.');
      } else if (m.t === 'map') {
        if (!mpMode) {
          unloadAllBlocks();
          mpBuildWorld(m.obs);
          mpMode = true;
          showFlow('');
          setState('play');
          toast('Sala ' + code);
          mpPublish();
          clearInterval(mpPublishTimer);
          mpPublishTimer = setInterval(mpPublish, 30000);
        }
      } else if (m.t === 'state') {
        mpApplyState(m);
      }
    };
    ws.onclose = () => {
      if (mpWs !== ws) return; // salida voluntaria
      const was = mpMode;
      mpLeave();
      if (was) setState('menu');
      showFlow('multi');
      mpSetMsg('Se perdió la conexión con el servidor.');
    };
  }
  function randomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let s = '';
    for (let i = 0; i < 6; i++) s += chars[(Math.random() * chars.length) | 0];
    return s;
  }
  async function mpRefreshList() {
    const box = $('mpList');
    box.textContent = 'Buscando salas...';
    try {
      const r = await fetch(API + '/api/rooms');
      const d = await r.json();
      box.textContent = '';
      if (!d.rooms || !d.rooms.length) { box.textContent = 'No hay salas públicas ahora.'; return; }
      const tbl = document.createElement('table');
      tbl.className = 'tbl';
      tbl.innerHTML = '<thead><tr><th>Sala</th><th>Anfitrión</th><th>Jugadores</th><th></th></tr></thead>';
      const tb = document.createElement('tbody');
      for (const room of d.rooms) {
        const tr = document.createElement('tr');
        for (const t of [room.name, room.host, room.players + ' / ' + room.max]) {
          const c = document.createElement('td'); c.textContent = t; tr.appendChild(c);
        }
        const c = document.createElement('td');
        const b = document.createElement('button');
        b.textContent = 'ENTRAR';
        b.addEventListener('click', () => { mpSetMsg('Entrando a la sala...'); mpConnect(room.code, 'city', false); });
        c.appendChild(b);
        tr.appendChild(c);
        tb.appendChild(tr);
      }
      tbl.appendChild(tb);
      box.appendChild(tbl);
    } catch (e) {
      box.textContent = 'No se pudo cargar la lista de salas.';
    }
  }
  document.querySelectorAll('[data-mp-open]').forEach((b) => {
    b.addEventListener('click', () => { showFlow('multi'); mpSetMsg(''); mpRefreshList(); });
  });
  $('mpCreate').addEventListener('click', () => {
    const code = randomCode();
    mpSetMsg('Creando sala ' + code + '...');
    mpConnect(code, $('mpMap').value, true);
  });
  $('mpJoin').addEventListener('click', () => {
    const code = $('mpCode').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length < 4) { mpSetMsg('Escribe un código de 4 a 8 caracteres.'); return; }
    mpSetMsg('Entrando a la sala...');
    mpConnect(code, 'city', false);
  });
  $('mpRefresh').addEventListener('click', mpRefreshList);

  streamFull(); // construye las manzanas cercanas antes de colocar zombis y objetos
  createNPCs();
  loadProgress();
  // Zombis iniciales (todavía sin partida: se colocan en el menú)
  for (let n = 0; n < 6; n++) makeZombie();
  for (const z of zombies) reviveZombie(z);
  for (let n = 0; n < 8; n++) spawnPickup(DROPS[n % DROPS.length]);
  setState('menu');
  startLoading();


  // ---------- cielo, luna, estrellas, polvo y HUD (procedural, sin archivos externos) ----------
  const SKY_R = Math.min(280, cam.maxZ - 20);
  function mulberry(seed) { return () => ((seed = (seed * 16807) % 2147483647) / 2147483647); }

  const skyTex = new BABYLON.DynamicTexture('skyTex', { width: 4, height: 256 }, scene, false);
  {
    const c = skyTex.getContext();
    const g = c.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, '#5c5c5c'); g.addColorStop(0.5, '#ffffff'); g.addColorStop(1, '#4e4e4e');
    c.fillStyle = g; c.fillRect(0, 0, 4, 256);
    skyTex.update();
  }
  // cielo de color plano que coincide con el color de la niebla, así el horizonte se funde
  const domeMat = new BABYLON.StandardMaterial('skyDomeMat', scene);
  domeMat.disableLighting = true; domeMat.backFaceCulling = false; domeMat.fogEnabled = false;
  domeMat.specularColor = BABYLON.Color3.Black(); domeMat.diffuseColor = BABYLON.Color3.Black();
  const dome = BABYLON.MeshBuilder.CreateSphere('skyDome', { diameter: SKY_R * 2, segments: 16, sideOrientation: BABYLON.Mesh.BACKSIDE }, scene);
  dome.material = domeMat; dome.infiniteDistance = true; dome.isPickable = false;

  const moonTex = new BABYLON.DynamicTexture('moonTex', { width: 256, height: 256 }, scene, false);
  {
    const c = moonTex.getContext(); c.clearRect(0, 0, 256, 256);
    const halo = c.createRadialGradient(128, 128, 40, 128, 128, 128);
    halo.addColorStop(0, 'rgba(190,210,255,0.38)'); halo.addColorStop(1, 'rgba(190,210,255,0)');
    c.fillStyle = halo; c.fillRect(0, 0, 256, 256);
    const disc = c.createRadialGradient(118, 112, 6, 128, 128, 62);
    disc.addColorStop(0, '#fbfcff'); disc.addColorStop(1, '#c4cde2');
    c.fillStyle = disc; c.beginPath(); c.arc(128, 128, 62, 0, Math.PI * 2); c.fill();
    c.fillStyle = 'rgba(110,120,145,0.22)';
    for (const [x, y, r] of [[108, 118, 14], [146, 140, 10], [132, 100, 7], [150, 108, 6], [118, 150, 9]]) {
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    }
    moonTex.hasAlpha = true; moonTex.update();
  }
  const moonMat = new BABYLON.StandardMaterial('moonMat', scene);
  moonMat.diffuseTexture = moonTex; moonMat.useAlphaFromDiffuseTexture = true;
  moonMat.emissiveTexture = moonTex; moonMat.emissiveColor = new BABYLON.Color3(1, 1, 1);
  moonMat.diffuseColor = BABYLON.Color3.Black(); moonMat.disableLighting = true;
  moonMat.backFaceCulling = false; moonMat.fogEnabled = false; moonMat.alpha = 0;
  const moon = BABYLON.MeshBuilder.CreatePlane('moon', { size: 38 }, scene);
  moon.material = moonMat; moon.billboardMode = BABYLON.Mesh.BILLBOARDMODE_ALL;
  moon.infiniteDistance = true; moon.isPickable = false;

  // polvo y motas en el aire (solo calidad media y alta)
  const dustNode = new BABYLON.TransformNode('dustNode', scene);
  const dust = new BABYLON.ParticleSystem('dust', config.quality === 'low' ? 0 : 60, scene);
  dust.particleTexture = rainTex;
  dust.emitter = dustNode;
  dust.minEmitBox = new BABYLON.Vector3(-14, -1, -14);
  dust.maxEmitBox = new BABYLON.Vector3(14, 3, 14);
  dust.direction1 = new BABYLON.Vector3(-0.25, 0.02, -0.15);
  dust.direction2 = new BABYLON.Vector3(0.25, 0.12, 0.15);
  dust.gravity = new BABYLON.Vector3(0, 0, 0);
  dust.minEmitPower = 0.2; dust.maxEmitPower = 0.5;
  dust.minSize = 0.04; dust.maxSize = 0.09;
  dust.minLifeTime = 3; dust.maxLifeTime = 6;
  dust.color1 = new BABYLON.Color4(0.85, 0.85, 0.8, 0.2);
  dust.color2 = new BABYLON.Color4(0.7, 0.72, 0.7, 0.1);
  dust.emitRate = config.quality === 'low' ? 0 : 25;
  dust.start();

  // resolución adaptable: baja la resolución si el FPS cae en el teléfono
  const baseScale = { low: 1.6, medium: 1, high: 1 }[config.quality] || 1;
  let scaleLevel = baseScale, adaptT = 0;
  function adaptResolution(dt) {
    adaptT += dt; if (adaptT < 2) return; adaptT = 0;
    const f = engine.getFps();
    if (f < 26 && scaleLevel < baseScale + 0.9) scaleLevel += 0.15;
    else if (f > 52 && scaleLevel > baseScale) scaleLevel -= 0.1;
    else return;
    engine.setHardwareScalingLevel(scaleLevel);
  }

  function updateSky(dt) {
    const e = Math.sin((dayT - 0.25) * Math.PI * 2);
    const daylight = clamp((e + 0.12) / 0.3, 0, 1);
    const night = 1 - daylight;
    const k = 1 - rainLevel * 0.35;
    const mix = (a, b) => a + (b - a) * daylight;
    domeMat.emissiveColor.copyFromFloats(mix(0.03, 0.42) * k, mix(0.035, 0.45) * k, mix(0.06, 0.48) * k);
    // la luna va en dirección opuesta al sol: sube de noche y se ve solo si está sobre el horizonte
    const my = -e;
    const md = new BABYLON.Vector3(0.5, my, 0.35).normalize().scale(SKY_R * 0.82);
    moon.position.copyFrom(md);
    moonMat.alpha = night * clamp(my * 2.5, 0, 1) * (1 - rainLevel * 0.8);
    dustNode.position.set(P.x, P.y + 1.5, P.z);
    dust.emitRate = config.quality === 'low' ? 0 : (inRun() ? 25 * (1 - rainLevel * 0.5) : 0);
  }

  // brújula de la parte superior (sin datos nuevos: usa el mismo yaw del jugador)
  const compassEl = $('compassStrip');
  if (compassEl) {
    let html = '';
    for (let copy = 0; copy < 2; copy++) {
      for (let d = 0; d < 360; d += 15) {
        const x = copy * 576 + (d / 360) * 576;
        const label = { 0: 'N', 90: 'E', 180: 'S', 270: 'O' }[d];
        html += '<span class="tk' + (label ? ' card' : '') + '" style="left:' + x.toFixed(1) + 'px">' + (label || d) + '</span>';
      }
    }
    compassEl.innerHTML = html;
  }
  const cntAlive = $('cntAlive'), cntKills = $('cntKills'), hudCounters = $('hudCounters');
  const hpText = $('hpText');
  function updateHud() {
    if (compassEl) {
      const deg = ((yaw * 180 / Math.PI) % 360 + 360) % 360;
      compassEl.style.left = 'calc(50% - ' + ((deg / 360) * 576).toFixed(1) + 'px)';
    }
    if (hudCounters) hudCounters.style.display = mpMode ? 'none' : '';
    if (cntAlive) cntAlive.textContent = P.alive ? '1' : '0';
    if (cntKills) cntKills.textContent = String(kills);
    if (hpText) hpText.textContent = 'HP ' + Math.max(0, Math.round(P.hp)) + '/100';
  }

  for (const m of scene.materials) { if ('maxSimultaneousLights' in m) m.maxSimultaneousLights = 6; }
  engine.runRenderLoop(() => {
    const dt = Math.min(engine.getDeltaTime() / 1000, 0.05);
    if (!mpMode) { streamUpdate(false); streamWork(6); respawnFar(); }
    updateDoors(dt);
    updateNPCs(dt);
    updateEnvironment(dt);
    updateSky(dt);
    adaptResolution(dt);
    if (mpMode) mpUpdate(dt);
    if (state === 'play' && !mpMode) {
      if (driving) updateDriving(dt); else updatePlayer(dt);
      for (const z of zombies) updateZombie(z, dt);
      for (const p of pickups) p.mesh.rotation.y += dt * 1.5;
      if (P.meleeCd > 0) P.meleeCd -= dt;
    }
    updateCamera();
    updateLamps();
    if (mapOpen) drawMap();
    if (inRun()) {
      torch.position.set(P.x, P.y + 1.6, P.z);
      $('hpFill').style.width = P.hp + '%';
      $('weapon').textContent = mpMode ? mpHud.weapon : driving ? 'Conduciendo' : equippedDef() ? ITEMS[equippedDef().id].name : 'Sin arma';
      updateHud();
      $('hurt').style.opacity = String(hurtFlash * 0.9);
      hurtFlash = Math.max(0, hurtFlash - dt * 1.5);
    }
    scene.render();
  });
  window.addEventListener('resize', () => engine.resize());
  document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'play') setState('pause'); });

  // Puente para la capa de interfaz (ui.js): sólo expone lo que la interfaz necesita
  window.AZGame = {
    engine, scene, config, saveConfig, progress, saveProgress, MISSIONS, SHOP_ITEMS,
    buildPlayerModel, setState, openShop, renderShop, toast,
    startRun,
    replayIntro() { introReplay = true; startIntro(); },
    resetProgress() {
      progress.coins = 0; progress.totalKills = 0;
      Object.assign(progress.stats, { pickups: 0, talks: 0, gate: 0 });
      for (const k of Object.keys(progress.done)) delete progress.done[k];
      saveProgress();
    },
    fps: () => engine.getFps(),
    inGame: () => inRun() && !lobbyView(),
  };
})();
