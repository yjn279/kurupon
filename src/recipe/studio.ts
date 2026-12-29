// 撮影台。立体に光を当てて、動かせる1枚か、一覧に置く静止画にする
import * as T from 'three'
import { DIRECTIONS, floorMaterial, GRID, PEEK, turnLamps, VIEWS, type Stage } from './light.ts'
import { CASTERS, type Model } from './model.ts'

const RADIAN = Math.PI / 180

/** 正面から見た左右と上下の角度、レンズの画角、品の大きさの割合、床の影の有無 */
export type View = { yaw: number; pitch: number; lens?: number; zoom?: number; floor?: boolean }

/** どの品も、この角度から見せる */
export const TOY_VIEW: View = { yaw: 18, pitch: 22 }

/** 画面いっぱいの1枚の板に描く */
function screenQuad(fragmentShader: string, uniforms: Record<string, T.IUniform>, add = false) {
  const material = new T.ShaderMaterial({
    vertexShader: 'varying vec2 p;void main(){p=position.xy;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader,
    uniforms,
    blending: add ? T.CustomBlending : T.NoBlending,
    blendSrc: T.OneFactor,
    blendDst: T.OneFactor,
    depthTest: false,
  })
  const mesh = new T.Mesh(new T.PlaneGeometry(2, 2), material)
  mesh.frustumCulled = false
  return mesh
}

// 指定の方向から見た色と奥行き。部品の写し1つを、1方向ぶんの像にする
const scanVertex = `
attribute vec3 tint;attribute vec4 coat;
uniform vec3 dirs[${VIEWS}],center;uniform float grid,reach,pick;
varying vec4 seen;
void main(){
  vec3 d=dirs[gl_InstanceID],u=normalize(vec3(d.z,0.,-d.x)),v=cross(d,u);
  vec3 p=((modelMatrix*vec4(position,1.)).xyz-center)/reach;
  float z=dot(p,d);
  seen=vec4(tint,z+2.);
  vec2 q=(vec2(gl_InstanceID%int(grid),gl_InstanceID/int(grid))+vec2(dot(p,u),dot(p,v))*.5+.5)/grid;
  gl_Position=coat.w>500.?vec4(2.,2.,2.,1.):vec4(q*2.-1.,z*(pick*1.8-.9),1.);
}`

// 床に落ちる、空の光の影
const settleFragment = `${PEEK}
varying vec2 p;uniform float spread;
void main(){
  vec3 at=(vec3(p.x*spread,.15,p.y*spread)-center)/reach;
  float sum=0.,all=0.,a=6.283*grain(gl_FragCoord.xy);
  for(int i=0;i<${VIEWS / 2};i++){
    float w=dirs[i].y;
    for(int j=0;j<10;j++){
      float t=a+float(j)*2.39996,r=(float(j)+.3)/10.*.2;
      vec4 s=peek(atlas,${GRID}.,i,dirs[i],at,vec3(0.,1.,0.),r*vec2(cos(t),sin(t)));
      float shut=smoothstep(.002,.012,s.w);
      sum+=w*(1.-shut);all+=w;
    }
  }
  gl_FragColor=vec4(vec3(sum/all),1.)*.25;
}`

// 床からの高さ。低い所ほど濃く、透ける物は少し薄い
const soleVertex = `attribute vec4 coat;uniform float spread;varying float h,k;
void main(){vec3 w=(modelMatrix*vec4(position,1.)).xyz;h=w.y;k=coat.x<.15?.9:1.;gl_Position=vec4(w.xz/spread,h/spread-.5,1.);}`

// 空の光の影に、接した所の影を重ねる。1回目は細かく、2回目は接した所だけを広くぼかす
const blurFragment = `varying vec2 p;uniform sampler2D src,feet;uniform float wide;
void main(){vec4 s=vec4(0.);float a=0.;vec2 c=p*.5+.5;
  for(int y=-3;y<=3;y++)for(int x=-3;x<=3;x++){
    vec2 q=vec2(x,y)/256.;
    float w=exp(-float(x*x+y*y)*.16);
    s+=w*vec4(texture2D(src,c+q*(1.-wide)).rgb,texture2D(feet,c+q*(1.+wide)).a);a+=w;
  }
  gl_FragColor=s/a;
  gl_FragColor.a=mix(gl_FragColor.a,(gl_FragColor.a*1.25+texture2D(feet,c).a)*.5,wide);}`

/** 1つの描画先を使い回す撮影台 */
export function createStudio() {
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true })
  renderer.autoClear = false
  renderer.outputColorSpace = T.LinearSRGBColorSpace
  renderer.setClearColor(0, 0)
  const screen = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const scan = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  scan.layers.set(CASTERS)

  const half = { type: T.HalfFloatType }
  const far = new T.WebGLRenderTarget(2048, 2048, half)
  const key = new T.WebGLRenderTarget(1024, 1024, half)
  const shared = {
    dirs: { value: DIRECTIONS },
    grid: { value: GRID },
    center: { value: new T.Vector3() },
    reach: { value: 1 },
  }
  const scanner = new T.ShaderMaterial({
    uniforms: { ...shared, pick: { value: 0 } },
    vertexShader: scanVertex,
    fragmentShader: 'precision highp float;varying vec4 seen;void main(){gl_FragColor=seen;}',
    side: T.DoubleSide,
    blending: T.NoBlending,
  })
  const pick = { value: 0 }
  const first = { value: null as T.Texture | null }
  const lining = new T.ShaderMaterial({
    uniforms: { ...shared, pick, first },
    vertexShader: scanVertex,
    fragmentShader: `precision highp float;varying vec4 seen;uniform sampler2D first;uniform float pick,reach;
void main(){
  if(pick>.5&&seen.a<texelFetch(first,ivec2(gl_FragCoord.xy),0).a-3./reach)discard;
  gl_FragColor=seen;
}`,
    side: T.BackSide,
    blendSrc: T.OneFactor,
    blendDst: T.ZeroFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneFactor,
  })
  const sole = new T.ShaderMaterial({
    uniforms: { spread: { value: 1 } },
    vertexShader: soleVertex,
    fragmentShader: 'varying float h,k;void main(){gl_FragColor=vec4(k*exp(-max(0.,h)*.35));}',
    side: T.DoubleSide,
    blending: T.NoBlending,
  })
  const blurring = {
    src: { value: null as T.Texture | null },
    feet: { value: null as T.Texture | null },
    wide: { value: 0 },
  }
  const blur = screenQuad(blurFragment, blurring)
  const layerSource = { value: null as T.Texture | null }
  const share = { value: 1 }
  const layer = screenQuad(
    'varying vec2 p;uniform sampler2D src;uniform float share;void main(){gl_FragColor=texture2D(src,p*.5+.5)*share;}',
    { src: layerSource, share },
    true,
  )

  function render(scene: T.Object3D, camera: T.Camera, target: T.WebGLRenderTarget | null, clear = true) {
    renderer.setRenderTarget(target)
    if (clear) renderer.clear()
    renderer.render(scene, camera)
  }

  /** dirs の各方向から見た色と奥行きを、縦横 grid 枚ずつ並べて target に撮る */
  function trace(scene: T.Scene, { stage }: Model, target: T.WebGLRenderTarget, dirs: T.Vector3[], grid: number) {
    scene.traverse((object) => {
      if (object instanceof T.InstancedMesh) object.count = grid * grid
    })
    shared.dirs.value = dirs
    shared.grid.value = grid
    shared.center.value = stage.center.value
    shared.reach.value = stage.reach.value
    scene.overrideMaterial = scanner
    render(scene, scan, target)
    if (grid > 1) {
      // さえぎられた所から見えるのは、さえぎる部品のこちら側の面。その色で塗り直す。
      // 重ねた薄い板は1つの部品とみなし、いちばんこちらの面を選ぶ
      scene.overrideMaterial = lining
      lining.blending = T.NoBlending
      pick.value = 0
      first.value = null
      render(scene, scan, far)
      lining.blending = T.CustomBlending
      pick.value = 1
      first.value = far.texture
      renderer.setRenderTarget(target)
      renderer.clearDepth()
      render(scene, scan, target, false)
    }
    scene.overrideMaterial = null
  }

  /** 立体1つの下ごしらえ。全方向からの像と、床の影を撮る */
  function prepare(scene: T.Scene, model: Model) {
    const { stage } = model
    const atlas = new T.WebGLRenderTarget(2048, 2048, half)
    const ground = new T.WebGLRenderTarget(512, 512)
    const feet = new T.WebGLRenderTarget(512, 512, half)
    const soft = new T.WebGLRenderTarget(512, 512, half)
    const rough = new T.WebGLRenderTarget(256, 256, half)
    stage.atlas.value = atlas.texture
    const settle = screenQuad(settleFragment, stage, true)
    // 向きを少しずつ回して重ね、床の影のむらをならす
    for (const turn of [1, 2, 3, 0]) {
      stage.dirs.value = DIRECTIONS.map((direction) =>
        direction.clone().applyAxisAngle(new T.Vector3(0, 1, 0), turn * 0.6),
      )
      trace(scene, model, atlas, stage.dirs.value, GRID)
      render(settle, screen, rough, turn === 1)
    }
    scene.overrideMaterial = sole
    sole.uniforms.spread.value = stage.spread.value
    render(scene, screen, feet)
    scene.overrideMaterial = null
    for (const [wide, src, near, target] of [
      [0, rough, feet, soft],
      [1, soft, soft, ground],
    ] as const) {
      blurring.wide.value = wide
      blurring.src.value = src.texture
      blurring.feet.value = near.texture
      render(blur, screen, target)
    }
    stage.ground.value = ground.texture
    settle.material.dispose()
    settle.geometry.dispose()
    for (const target of [rough, feet, soft]) target.dispose()
    return [atlas, ground]
  }

  /** 立体1つを撮る用意をする。size は1辺の画素の数 */
  function frame(model: Model, size: number, { yaw, pitch, lens = 17, zoom = 0.81, floor = true }: View) {
    const { stage, silhouette, object } = model
    const scene = new T.Scene().add(object)
    const camera = new T.PerspectiveCamera()
    const owned: { dispose: () => void }[] = silhouette ? [] : prepare(scene, model)
    const distance = stage.reach.value / Math.tan((lens / 2) * RADIAN)
    function aim(yaw: number, pitch: number) {
      camera.position
        .setFromSphericalCoords(distance, (90 - pitch) * RADIAN, yaw * RADIAN)
        .add(stage.center.value)
      camera.lookAt(stage.center.value)
      camera.updateMatrixWorld()
      turnLamps(stage, yaw * RADIAN)
    }
    aim(yaw, pitch)

    // 品がまん中に収まるように切り取る
    const box = new T.Box2()
    const point = new T.Vector3()
    const matrix = new T.Matrix4()
    object.updateMatrixWorld(true)
    object.traverse((mesh) => {
      if (!(mesh instanceof T.Mesh) || mesh instanceof T.InstancedMesh) return
      matrix.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld)
      const { position } = mesh.geometry.attributes
      for (let i = 0; i < position.count; i++) {
        const { x, y, z } = point.fromBufferAttribute(position, i).applyMatrix4(matrix)
        box.expandByPoint(new T.Vector2(x / -z, y / -z))
      }
    })
    const center = box.getCenter(new T.Vector2())
    const span = box.getSize(new T.Vector2())
    const radius = Math.max(span.x, span.y) / zoom / 2
    // ピントは品の少し手前に合う
    const focus = distance - stage.reach.value * 0.45
    const near = distance * 0.3
    const home = camera.position.clone()
    /** レンズの中の位置 (dx, dy) から見る。(sx, sy) は、画素の中のずれ */
    function look(dx: number, dy: number, sx: number, sy: number) {
      camera.position
        .copy(home)
        .addScaledVector(point.setFromMatrixColumn(camera.matrixWorld, 0), dx)
        .addScaledVector(point.setFromMatrixColumn(camera.matrixWorld, 1), dy)
      camera.updateMatrixWorld()
      const x = center.x - dx / focus + sx * radius
      const y = center.y - dy / focus + sy * radius
      camera.projectionMatrix.makePerspective(
        (x - radius) * near,
        (x + radius) * near,
        (y + radius) * near,
        (y - radius) * near,
        near,
        distance * 6,
      )
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    }
    look(0, 0, 0, 0)
    if (floor && !silhouette) {
      const ground = new T.Mesh(new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), floorMaterial(stage))
      ground.frustumCulled = false
      scene.add(ground)
      owned.push(ground.geometry, ground.material)
    }

    return {
      /** 見る角度を変える */
      turn(yaw: number, pitch: number) {
        aim(yaw, pitch)
        home.copy(camera.position)
        look(0, 0, 0, 0)
      },
      /** passes が1なら動かしている間の1枚。多くすると、目線を少しずつずらして重ねた静止画になる */
      draw(passes = 1, pixels = size): HTMLCanvasElement {
        if (!silhouette) {
          trace(scene, model, key, [stage.lampN.value[0], ...DIRECTIONS.slice(1)], 1)
          stage.keyMap.value = key.texture
        }
        if (renderer.domElement.width !== pixels) renderer.setSize(pixels, pixels, false)
        if (passes === 1) {
          render(scene, camera, null)
          return renderer.domElement
        }
        const one = new T.WebGLRenderTarget(size, size, { samples: 4 })
        const sum = new T.WebGLRenderTarget(size, size, { ...half, depthBuffer: false })
        for (let i = 0; i < passes; i++) {
          const angle = i * 2.39996
          const shift = Math.sqrt((i + 0.5) / passes) * stage.reach.value * 0.028
          stage.seed.value = (i * 0.618034) % 1
          look(
            shift * Math.cos(angle),
            shift * Math.sin(angle),
            (((i * 0.7549) % 1) - 0.5) / size,
            (((i * 0.5698) % 1) - 0.5) / size,
          )
          render(scene, camera, one)
          layerSource.value = one.texture
          share.value = 1 / passes
          render(layer, screen, sum, i === 0)
        }
        stage.seed.value = 0
        look(0, 0, 0, 0)
        layerSource.value = sum.texture
        share.value = 1
        render(layer, screen, null)
        one.dispose()
        sum.dispose()
        return renderer.domElement
      },
      dispose() {
        scene.remove(object)
        owned.forEach((item) => item.dispose())
      },
    }
  }

  return { frame }
}
export type Studio = ReturnType<typeof createStudio>
