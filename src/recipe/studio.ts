// 撮影台。立体に光を当てて、動かせる1枚か、一覧に置く静止画にする
import * as T from 'three'
import { LIMITS } from '../../server/recipe/format.ts'
import { DIRECTIONS, floorMaterial, GRID, heightMaterial, PEEK, turnLamps, VIEWS } from './light.ts'
import { CASTERS, type Model, type Toy } from './model.ts'

const RADIAN = Math.PI / 180

/** 正面から見た左右と上下の角度、レンズの画角、品の大きさの割合、床の影の有無 */
export type View = { yaw: number; pitch: number; lens?: number; zoom?: number; floor?: boolean }

/** 設計図が角度を省いた品の向き。遠くから撮ったように、奥行きで形がゆがまないレンズを使う */
export const TOY_VIEW: View = { yaw: 18, pitch: 22, lens: 1 }

/** 手に取った品を、上下に傾けられる角度 */
export const LEAN = LIMITS.pitch

/** 立体の全部の点の、いまの位置 */
function vertices(object: T.Object3D) {
  const lists: Float32Array[] = []
  object.updateMatrixWorld(true)
  object.traverseVisible((mesh) => {
    if (!(mesh instanceof T.Mesh) || mesh instanceof T.InstancedMesh) return
    lists.push(mesh.geometry.attributes.position.clone().applyMatrix4(mesh.matrixWorld).array)
  })
  const all = new Float32Array(lists.reduce((sum, list) => sum + list.length, 0))
  let at = 0
  for (const list of lists) {
    all.set(list, at)
    at += list.length
  }
  return all
}

/** 止まっている時と、反応でいちばん大きく動いた時の、いろいろな向きで外側に来る点 */
function outlineOf(toy: Toy) {
  const outline: number[] = []
  toy.reach(() => {
    const all = vertices(toy.object)
    for (const { x, y, z } of DIRECTIONS) {
      let best = 0
      let far = -Infinity
      for (let i = 0; i < all.length; i += 3) {
        const reach = all[i] * x + all[i + 1] * y + all[i + 2] * z
        if (reach > far) [far, best] = [reach, i]
      }
      outline.push(all[best], all[best + 1], all[best + 2])
    }
  })
  return new Float32Array(outline)
}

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

/** 描画が止まってから、戻るのを待つ秒数。画面を見ていない間は数えない。戻らなければ、画面の中身を読み込み直す */
const RETURN = 10

type Watcher = (failure?: Error) => void
const watchers = new Set<Watcher>()
/** 描画が戻らないと分かった訳 */
let broken: Error | undefined

/**
 * iOS は描画を止めることがある。戻って焼き直しが済むたびに watcher を呼ぶ。戻せないときは、訳を渡す。
 * 返す関数でやめる
 */
export function watchDrawing(watcher: Watcher) {
  watchers.add(watcher)
  return () => void watchers.delete(watcher)
}

function tell(failure?: Error) {
  broken = failure
  for (const watcher of [...watchers]) watcher(failure)
}

/** 立体の全部の部分のいまの置き方を覚える。返す関数は、覚えた置き方にして run し、元に戻す */
function keepPose(object: T.Object3D) {
  function read() {
    const pose = new Map<T.Object3D, { place: T.Vector3; turn: T.Quaternion; scale: T.Vector3; visible: boolean }>()
    object.traverse((part) => {
      const { position, quaternion, scale, visible } = part
      pose.set(part, { place: position.clone(), turn: quaternion.clone(), scale: scale.clone(), visible })
    })
    return pose
  }
  /** 覚えた後で加わった部分は隠す */
  function write(pose: ReturnType<typeof read>) {
    object.traverse((part) => {
      const kept = pose.get(part)
      part.visible = kept?.visible ?? false
      if (!kept) return
      part.position.copy(kept.place)
      part.quaternion.copy(kept.turn)
      part.scale.copy(kept.scale)
    })
  }
  const first = read()
  return (run: () => void) => {
    const now = read()
    write(first)
    run()
    write(now)
  }
}

/** 描画を失った状態では、撮影台を作れない */
export class Lost extends Error {}

/**
 * 描画先を新しく作れるようになると解ける。毎秒確かめ、RETURN 秒で戻らなければ失敗する。
 * 画面を見ていない間は、秒を数えない
 */
export async function drawable(waited = 0): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 1000))
  const probe = document.createElement('canvas').getContext('webgl2')
  if (probe && !probe.isContextLost()) return void probe.getExtension('WEBGL_lose_context')?.loseContext()
  if (waited >= RETURN) throw new Error('描画が戻りません')
  return drawable(waited + (document.hidden ? 0 : 1))
}

/** 1つの描画先を使い回す撮影台 */
export function createStudio() {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('webgl2', { antialias: true })
  if (context?.isContextLost()) throw new Lost('描画が止まっています')
  const renderer = new T.WebGLRenderer({ canvas, context: context ?? undefined, alpha: true, antialias: true })
  renderer.autoClear = false
  renderer.outputColorSpace = T.LinearSRGBColorSpace
  renderer.setClearColor(0, 0)
  /** 描画が止まっている間は真。この間に描いた1枚は、何も写らない */
  const lost = () => renderer.getContext().isContextLost()
  /** 使っている立体ごとの、影の焼き直し */
  const bakes = new Set<() => void>()
  let overdue: ReturnType<typeof setTimeout>
  /** 描画が止まった回数 */
  let stops = 0
  function count(seconds: number) {
    overdue = setTimeout(() => {
      const waited = seconds + (document.hidden ? 0 : 1)
      if (waited < RETURN) count(waited)
      else location.reload()
    }, 1000)
  }
  renderer.domElement.addEventListener('webglcontextlost', () => {
    stops++
    count(0)
  })
  /** 止まっている間の失敗は、描きかけを残す。あったら、戻った時に読み込み直して作り直す */
  let torn = false
  /** 描画が止まっていれば真。いま起きた失敗は、止まったせいとみなす */
  function stumbled() {
    torn ||= lost()
    return lost()
  }
  // three.js が先に描画の用意を戻す。中身が消えた影を焼き直してから知らせる
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    clearTimeout(overdue)
    if (torn) return location.reload()
    // 戻ってすぐにまた止まったら、次に戻るのを待つ
    if (lost()) return
    try {
      // 戻った直後は消す色が不透明の黒なので、指定し直す
      renderer.setClearColor(0, 0)
      bakes.forEach((bake) => bake())
    } catch (error) {
      if (stumbled()) return
      tell(new Error('描画を戻せませんでした', { cause: error }))
      return
    }
    tell()
  })
  /** 描ける状態になるまで待つ */
  function ready() {
    if (broken) return Promise.reject(broken)
    if (!lost()) return Promise.resolve()
    return new Promise<void>((resolve, reject) => {
      const stop = watchDrawing((failure) => {
        stop()
        if (failure) reject(failure)
        else resolve()
      })
    })
  }
  const screen = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const scan = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  scan.layers.set(CASTERS)

  const float = { type: T.HalfFloatType }
  const far = new T.WebGLRenderTarget(2048, 2048, float)
  const key = new T.WebGLRenderTarget(1024, 1024, float)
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
    if (grid > 1 && !stage.depthOnly.value) {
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

  /** 立体1つの下ごしらえ。全方向からの像を atlas に、床の影を ground に撮る */
  function prepare(scene: T.Scene, model: Model, atlas: T.WebGLRenderTarget, ground: T.WebGLRenderTarget) {
    const { stage } = model
    const feet = new T.WebGLRenderTarget(512, 512, float)
    const soft = new T.WebGLRenderTarget(512, 512, float)
    const rough = new T.WebGLRenderTarget(256, 256, float)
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
  }

  /**
   * 立体1つを撮る用意をする。size は1辺の画素の数。
   * 手に取って回す品は toy に渡す。どの向きでも、反応の途中でも収まるところまで、描く範囲だけを上下左右へ広げる
   */
  function frame(
    model: Model,
    size: number,
    view: View,
    toy: Toy | null = null,
  ) {
    const { stage, silhouette, object, pose } = model
    const yaw = pose?.yaw ?? view.yaw
    const pitch = pose?.pitch ?? view.pitch
    const { lens = 17, zoom = 0.81, floor = true } = view
    const scene = new T.Scene().add(object)
    const camera = new T.PerspectiveCamera()
    const owned: { dispose: () => void }[] = []
    let board: T.Mesh | undefined
    let bake: (() => void) | undefined
    if (!silhouette) {
      const atlas = new T.WebGLRenderTarget(2048, 2048, float)
      const ground = new T.WebGLRenderTarget(512, 512)
      owned.push(atlas, ground)
      // 影は置いた時の姿で焼く。焼き直しも、途中の姿ではなく同じ姿で撮る
      const posed = keepPose(object)
      prepare(scene, model, atlas, ground)
      bake = () =>
        posed(() => {
          const shown = board?.visible
          if (board) board.visible = false
          prepare(scene, model, atlas, ground)
          if (board) board.visible = shown!
        })
      bakes.add(bake)
    }
    const distance = stage.reach.value / Math.tan((lens / 2) * RADIAN)
    const ground = object.position.y
    function stand(yaw: number, pitch: number) {
      camera.position
        .setFromSphericalCoords(distance, (90 - pitch) * RADIAN, yaw * RADIAN)
        .add(stage.center.value)
      camera.lookAt(stage.center.value)
      camera.updateMatrixWorld()
    }
    /** いま立っている所から見た、左右と上下の端 */
    function edges(points: Float32Array) {
      const e = camera.matrixWorldInverse.elements
      const edge = { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity }
      for (let i = 0; i < points.length; i += 3) {
        const x = points[i]
        const y = points[i + 1]
        const z = points[i + 2]
        const depth = -(e[2] * x + e[6] * y + e[10] * z + e[14])
        const across = (e[0] * x + e[4] * y + e[8] * z + e[12]) / depth
        const up = (e[1] * x + e[5] * y + e[9] * z + e[13]) / depth
        if (across < edge.left) edge.left = across
        if (across > edge.right) edge.right = across
        if (up < edge.bottom) edge.bottom = up
        if (up > edge.top) edge.top = up
      }
      return edge
    }

    // 品がまん中に収まるように切り取る
    stand(yaw, pitch)
    // 機械の屋根の飾り（crown）は数えず、どの形の機械も同じ範囲で撮る
    const crown = model.live.crown?.[0]
    if (crown) crown.visible = false
    const rest = edges(vertices(object))
    if (crown) crown.visible = true
    const middle = { x: (rest.left + rest.right) / 2, y: (rest.bottom + rest.top) / 2 }
    const half = Math.max(rest.right - rest.left, rest.top - rest.bottom) / zoom / 2
    const center = { ...middle }
    let radius = half
    let room = 1
    const outline = toy && outlineOf(toy)
    /** 左右の端が切り取りの外へ出る向きでは、出る分だけ横へずらし、それでも入らなければ少し引く */
    function follow() {
      const { left, right, bottom, top } = edges(outline!)
      const inside = half * 0.98
      const back = Math.max(1, (right - left) / 2 / inside)
      center.x = Math.max(right - inside * back, Math.min(left + inside * back, middle.x))
      radius = half * back * room
      return Math.max(top - middle.y, middle.y - bottom) / (half * back)
    }
    if (outline) {
      let tall = 1
      for (let pitch = -LEAN; pitch <= LEAN; pitch += LEAN / 5) {
        for (let turn = 0; turn < 360; turn += 15) {
          stand(yaw + turn, pitch)
          tall = Math.max(tall, follow())
        }
      }
      // 調べた向きの間と、選んだ点の間の分
      room = tall * 1.03
    }
    stage.room.value = room
    const full = Math.round(size * room)

    // 部品の境目の影に使う高さ。景品だけに要る
    const relief =
      pose && !silhouette
        ? { target: new T.WebGLRenderTarget(full, full), material: heightMaterial(stage) }
        : null
    if (relief) {
      stage.heights.value = relief.target.texture
      owned.push(relief.target, relief.material)
    }

    // ピントは品の少し手前に合う
    const focus = distance - stage.reach.value * 0.45
    const near = distance * 0.3
    let front = false
    const home = new T.Vector3()
    const point = new T.Vector3()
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
        front ? distance : distance * 6,
      )
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    }
    function aim(yaw: number, pitch: number) {
      stand(yaw, pitch)
      if (outline) follow()
      turnLamps(stage, yaw * RADIAN)
      home.copy(camera.position)
      look(0, 0, 0, 0)
    }
    aim(yaw, pitch)
    if (floor && !silhouette) {
      const material = floorMaterial(stage)
      board = new T.Mesh(new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), material)
      board.frustumCulled = false
      scene.add(board)
      owned.push(board.geometry, material)
    }

    return {
      /** 1辺の画素の数。描く範囲を広げた分だけ、size より多い */
      size: full,
      /** 描く範囲を広げた割合 */
      room,
      /** 切り取りの中の位置（-1〜1、右と上が正）へ、目から伸ばした線 */
      ray(x: number, y: number) {
        const caster = new T.Raycaster()
        caster.setFromCamera(new T.Vector2(x, y), camera)
        return caster.ray
      },
      /** 立体の中の点が、切り取りのどこに写るか（-1〜1、右と上が正） */
      point(at: T.Vector3) {
        return at.clone().project(camera)
      },
      /** 見る角度を変える */
      turn(x: number, y: number) {
        // 品ごとの角度から回し始め、上下の端はどの品も同じにする
        const delta = y - view.pitch
        const end = delta < 0 ? -LEAN : LEAN
        aim(x + yaw - view.yaw, pitch + delta * ((end - pitch) / (end - view.pitch)))
      },
      /** on の間は、まん中より手前の側だけを、床なしで描く。影は直前の1枚の物を使う */
      half(on: boolean) {
        front = on
        if (board) board.visible = !on
        look(0, 0, 0, 0)
      },
      /** passes が1なら動かしている間の1枚。多くすると、目線を少しずつずらして重ねた静止画になる */
      draw(passes = 1, pixels = full): HTMLCanvasElement {
        // 跳ねて床から離れた分だけ、床の影を薄く広げる
        stage.lift.value = Math.max(0, object.position.y - ground) / model.size
        if (!silhouette && !front) {
          trace(scene, model, key, [stage.lampN.value[0], ...DIRECTIONS.slice(1)], 1)
          stage.keyMap.value = key.texture
        }
        if (renderer.domElement.width !== pixels) renderer.setSize(pixels, pixels, false)
        if (relief) {
          stage.span.value = radius * distance * 2
          stage.pixels.value = pixels
          if (board) board.visible = false
          scene.overrideMaterial = relief.material
          render(scene, camera, relief.target)
          scene.overrideMaterial = null
          if (board) board.visible = !front
        }
        if (passes === 1) {
          render(scene, camera, null)
          return renderer.domElement
        }
        const one = new T.WebGLRenderTarget(full, full, { samples: 4 })
        const sum = new T.WebGLRenderTarget(full, full, { ...float, depthBuffer: false })
        for (let i = 0; i < passes; i++) {
          const angle = i * 2.39996
          const shift = Math.sqrt((i + 0.5) / passes) * stage.reach.value * 0.028
          stage.seed.value = (i * 0.618034) % 1
          look(
            shift * Math.cos(angle),
            shift * Math.sin(angle),
            (((i * 0.7549) % 1) - 0.5) / full,
            (((i * 0.5698) % 1) - 0.5) / full,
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
        if (bake) bakes.delete(bake)
        scene.remove(object)
        owned.forEach((item) => item.dispose())
      },
    }
  }

  return { frame, lost, ready, stumbled, stops: () => stops }
}
export type Studio = ReturnType<typeof createStudio>
