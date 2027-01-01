// 光と質感。撮影台の照明、部品どうしの影と照り返し、仕上げごとの見え方を決める
import * as T from 'three'

/** 全方向へ均等に散らした向きの数 */
export const VIEWS = 64
/** VIEWS 枚の像を、1枚の絵に縦横この数ずつ並べる */
export const GRID = 8

// 各方向から見た奥行きと色を先に撮っておき、
// 空の光がどれだけ届くかと、となりの部品の色の照り返しを画素ごとに求める
export const DIRECTIONS = Array.from({ length: VIEWS }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / VIEWS
  const radius = Math.sqrt(1 - y * y)
  const angle = i * Math.PI * (3 - Math.sqrt(5))
  return new T.Vector3(radius * Math.cos(angle), y, radius * Math.sin(angle))
})

const UP = new T.Vector3(0, 1, 0)

// 四角い照明。向き、半分の幅と高さ、明るさ。カメラの左右の向きに付いて回る
const LAMPS = [
  { at: new T.Vector3(-0.56, 1.12, 0.84).normalize(), width: 0.3, height: 0.24, power: 13 },
  { at: new T.Vector3(1, 0.42, 0.34).normalize(), width: 0.085, height: 0.46, power: 7 },
  { at: new T.Vector3(0.15, 1.3, -0.66).normalize(), width: 0.8, height: 0.17, power: 3.2 },
]

/** 立体1つの照らされ方。描く部品の全部が、この同じ値を読む */
export function createStage(center: T.Vector3, reach: number) {
  const vectors = (count: number) => ({ value: Array.from({ length: count }, () => new T.Vector3()) })
  return {
    /** 各方向から見た色と奥行き */
    atlas: { value: null as T.Texture | null },
    /** 色を撮らず、奥行きだけにする */
    depthOnly: { value: false },
    /** 景品をカメラから見た、面の高さ。境目の影に使う */
    heights: { value: null as T.Texture | null },
    /** heights に写る幅。0なら、境目の影を付けない */
    span: { value: 0 },
    /** heights の1辺の画素の数 */
    pixels: { value: 0 },
    /** 主照明から見た奥行き */
    keyMap: { value: null as T.Texture | null },
    /** 床に落ちる影 */
    ground: { value: null as T.Texture | null },
    dirs: { value: DIRECTIONS },
    rads: vectors(VIEWS),
    lampN: vectors(LAMPS.length),
    lampU: vectors(LAMPS.length),
    lampV: vectors(LAMPS.length),
    lampC: { value: LAMPS.map((lamp) => lamp.power) },
    aside: { value: new T.Vector3() },
    center: { value: center },
    /** 中心から、いちばん遠い所まで */
    reach: { value: reach },
    /** 床の広さの半分 */
    spread: { value: reach * 2.2 },
    /** 粒の並びをずらす値 */
    seed: { value: 0 },
    /** 描く範囲を広げた割合。床の影は、広げる前の左右の端で消える */
    room: { value: 1 },
    /** 床から離れた高さ。品の大きさを1とする */
    lift: { value: 0 },
    /** へこみの中心と、広がりの半径 */
    dent: { value: new T.Vector4(0, 0, 0, 1) },
    /** へこむ所の面の向きと、深さ。負ならふくらむ */
    push: { value: new T.Vector4() },
  }
}
export type Stage = ReturnType<typeof createStage>

/** 照明を、カメラの左右の角度に合わせる */
export function turnLamps(stage: Stage, yaw: number) {
  const turned = (x: number, y: number, z: number) => new T.Vector3(x, y, z).applyAxisAngle(UP, yaw)
  LAMPS.forEach(({ at, width, height }, i) => {
    const normal = stage.lampN.value[i].copy(turned(...at.toArray()))
    const across = stage.lampU.value[i].crossVectors(UP, normal).normalize()
    stage.lampV.value[i].crossVectors(normal, across).divideScalar(height)
    across.divideScalar(width)
  })
  const aside = stage.aside.value.copy(turned(1, 0, 0))
  const front = turned(0, 0, 1)
  DIRECTIONS.forEach((direction, i) => {
    const side = Math.abs(direction.dot(aside))
    const power =
      direction.y < 0
        ? 0.5
        : 0.36 + 0.27 * direction.y + 0.13 * direction.dot(front) - 0.14 * side * (1 - direction.y)
    stage.rads.value[i].set(0.975 * power, 0.988 * power, 1.01 * power)
  })
}

/** 各方向の像を読む。shaders の共通の土台 */
export const PEEK = `
precision highp float;
precision highp int;
uniform sampler2D atlas;
uniform vec3 dirs[${VIEWS}], center;
uniform float reach;
float grain(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
// p は中心からの位置を reach で割ったもの、m は面の向き。shift だけずらした所を、面の傾きを差し引いて比べる。
// w が正なら、その方向は w だけ先の部品にふさがれている。
vec4 peek(sampler2D map,float grid,int i,vec3 d,vec3 p,vec3 m,vec2 shift){
  vec3 u=normalize(vec3(d.z,0.,-d.x)),v=cross(d,u);
  vec2 q=clamp(vec2(dot(p,u),dot(p,v))+shift,-.985,.985)*.5+.5;
  vec4 s=textureLod(map,(vec2(i%int(grid),i/int(grid))+q)/grid,0.);
  float lean=-dot(shift,vec2(dot(m,u),dot(m,v)))/max(.12,dot(m,d));
  return vec4(s.rgb,s.a-2.-dot(p,d)-max(lean,0.));
}`

const EXPOSE = `${PEEK}
uniform sampler2D keyMap,ground;
uniform vec3 lampN[${LAMPS.length}];
uniform float seed;
// 主照明の影。さえぎる物が近いほど縁が締まり、遠いほどやわらぐ。
float keyLight(vec3 p,vec3 m,float turn){
  float near=0.,hits=0.;
  for(int i=0;i<8;i++){
    float a=float(i)*2.39996+turn,r=sqrt((float(i)+.5)/8.)*4.5/reach;
    float w=peek(keyMap,1.,0,lampN[0],p,m,r*vec2(cos(a),sin(a))).w;
    if(w>.008){near+=w;hits++;}
  }
  if(hits<.5)return 1.;
  float size=clamp(near/hits*.15,.28/reach,6./reach),lit=0.;
  for(int i=0;i<16;i++){
    float a=float(i)*2.39996+turn,r=sqrt((float(i)+.5)/16.)*size;
    lit+=1.-smoothstep(.005,.013,peek(keyMap,1.,0,lampN[0],p,m,r*vec2(cos(a),sin(a))).w);
  }
  return lit/16.;
}
vec3 develop(vec3 c){
  c=mix(c,.78+.22*(1.-exp((.78-c)/.22)),step(.78,c));
  return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));
}`

/** 世界座標の w を、指の所だけ内側へ寄せる。面を描く処理と、高さを記録する処理で同じ形にする。
    深く寄せると、面の細かさが違う部品どうしがずれて突き抜けるので、浅く寄せ、深さは光の当たり方で見せる */
const PRESS = `
uniform vec4 dent,push;
vec3 pressed(vec3 w){
  vec3 q=(w-dent.xyz)/dent.w;
  float f=max(0.,1.-dot(q,q));
  return w-push.xyz*push.w*f*f*.35;
}`

const surfaceVertex = `${PRESS}
attribute vec3 tint;
attribute vec4 coat;
attribute float touch;
uniform mat4 rest;
varying float feel;
varying vec3 P,N,W,M,ink;
varying vec4 film;
varying vec2 place;
void main(){
  ink=tint;film=coat;feel=touch;
  #ifdef LABEL
  place=uv;
  #endif
  P=(rest*vec4(position,1.)).xyz;N=mat3(rest)*normal;
  vec4 w=modelMatrix*vec4(position,1.);
  // 影と光は、へこむ前の位置で調べる
  // 縦横で違う拡大をしても、面の向きが傾かない
  W=w.xyz;M=transpose(inverse(mat3(modelMatrix)))*normal;
  w.xyz=pressed(w.xyz);
  gl_Position=projectionMatrix*viewMatrix*w;
}`

const surfaceFragment = `${EXPOSE}
uniform sampler2D label;
uniform vec3 rads[${VIEWS}],lampU[${LAMPS.length}],lampV[${LAMPS.length}],aside;
uniform float lampC[${LAMPS.length}],glow,spread;
uniform vec4 dent,push;
varying vec3 P,N,W,M,ink;
varying vec4 film;
varying vec2 place;
varying float feel;
float hash(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float cloud(vec3 x){
  vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
    mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);
}
// 大きさの違う丸い粒を、まばらに散らす
float beads(vec3 x){
  vec3 i=floor(x-.5),q=x-i;
  float top=0.;
  for(int j=0;j<8;j++){
    vec3 c=vec3(j&1,j>>1&1,j>>2),k=i+c;
    float a=hash(k),b=hash(k+17.);
    vec3 d=q-c-.5-.3*(vec3(a,b,fract(a*7.+b*3.))-.5);
    top=max(top,(.35+.65*b)*(1.-smoothstep(.0,.22+.26*b,length(d))));
  }
  return top;
}
// つや消しの面の、細かい高さ
float relief(vec3 p,float feel){
  if(feel<.5)return cloud(p*2.4)*.026;
  if(feel<1.5){p*=2.5;return dot(sin(p),cos(p.yzx))*.13;}
  p=vec3(p.x*.8+p.y*.36-p.z*.48,p.y*.8+p.z*.6,p.x*.6-p.y*.48+p.z*.64);
  if(feel<2.5)return beads(p*.6)*.17+cloud(p*2.4)*.03;
  if(feel<3.5)return cloud(p*1.9)*.1-beads(p*.72+5.)*.3;
  return cloud(p*vec3(3.2,.8,3.2))*.22;
}
vec3 floorLight(vec3 p,vec3 d){
  vec2 q=p.xz+d.xz*p.y/max(.06,-d.y);
  return texture2D(ground,clamp(q/spread*.5+.5,0.,1.)).rgb;
}
// 照明と白い壁の映り込み。b が大きいほどぼける。
vec3 studio(vec3 r,vec3 p,float b){
  float side=abs(dot(r,aside));
  vec3 c=vec3(.97,.985,1.)*mix(.34,.62,smoothstep(-.25,.85,r.y))*(1.-.42*smoothstep(.45,.98,side)*(1.-b));
  c=mix(c,floorLight(p,r)*.9,smoothstep(.02+b*.3,-.12-b*.3,r.y));
  for(int i=0;i<${LAMPS.length};i++){
    float z=dot(r,lampN[i]);
    if(z<.05)continue;
    vec2 q=abs(vec2(dot(r,lampU[i]),dot(r,lampV[i])))/z;
    vec2 w=(.012+b*1.15)*vec2(length(lampU[i]),length(lampV[i]));
    vec2 e=smoothstep(1.+w,1.-w,q);
    c+=lampC[i]*e.x*e.y*(1.12-.2*dot(q,q))/(1.+30.*b*b);
  }
  return c;
}
// となりの色の照り返し。白い塗りが染まらないよう、色みを控える
vec3 bounce(vec3 c){return mix(vec3(dot(c,vec3(.2126,.7152,.0722))),c,.48)*.52;}
uniform sampler2D heights;
uniform float span,pixels;
float heightAt(vec2 uv){
  return dot(texture2D(heights,uv).rg,vec2(4.,4./255.));
}
// 部品の境目に落ちる影。向かい合う2点の勾配を足して平面の傾きを消し、離れた物の輪郭には付けない
float crevice(float turn){
  if(span==0.)return 1.;
  vec2 uv=gl_FragCoord.xy/pixels,dir=vec2(cos(turn),sin(turn));
  float z=heightAt(uv),sum=0.;
  for(int i=1;i<=14;i++){
    float t=float(i)/14.,r=.003+.066*t*t;
    vec2 a=(vec2(heightAt(uv+r*dir),heightAt(uv-r*dir))-z)/r;
    a=clamp(a,-2.,2.)*inversesqrt(1.+a*a)*(1.-smoothstep(vec2(2.),vec2(7.),abs(a)));
    sum+=max(0.,a.x+a.y-.075);
    dir=mat2(-.737,.676,-.676,-.737)*dir;
  }
  return exp(-.109*sum);
}
// 景品の明かり。電球色と昼光色を混ぜた、3500K くらいの部屋。向きはカメラから見た座標
const vec3 KEY=normalize(vec3(-4.,6.,4.)),RIM=normalize(vec3(4.,4.,-3.)),FRONT=normalize(vec3(2.,1.,4.));
const vec3 WARM=vec3(1.085,.98,.865),COOL=vec3(.86,.96,1.08);
// 照明 l の、面に映る丸い光。塗りが粗いほど広がる
float spot(vec3 n,vec3 l,float rough){
  float a=pow(rough,4.),nh=max(0.,dot(n,normalize(l+vec3(0.,0.,1.)))),d=1.-nh*nh*(1.-a);
  return a/(d*d)*.0032/max(.25,n.z);
}
// lit は主光の届き方、shade は境目の影
vec3 enamel(vec3 normal,vec3 paint,float gloss,float metal,float lit,float shade){
  vec3 n=normalize(mat3(viewMatrix)*normal),r=reflect(vec3(0.,0.,-1.),n);
  float key=.74*max(0.,dot(n,KEY))*(.52+.48*lit),rim=.51*max(0.,dot(n,RIM)),front=.085*max(0.,dot(n,FRONT));
  float dark=1.-min(1.,key+rim);
  // 黄色は影で緑に濁るので、影の側だけ、明るさを保って橙へ寄せる
  float yellow=clamp(1.5*(min(paint.r,paint.g)-paint.b),0.,1.);
  vec3 body=mix(paint,vec3(paint.r*1.12,paint.g*.93,paint.b*.8),yellow*dark);
  vec3 light=vec3(.345,.347,.35)+WARM*key+COOL*rim+front;
  // 白は影でも灰色に沈まず、明るい黄や肌色は中から光が回る
  float pale=smoothstep(.25,.8,min(paint.r,min(paint.g,paint.b)));
  float milk=smoothstep(.55,.98,paint.r)*smoothstep(.4,.7,paint.g)*smoothstep(.04,.17,paint.b)*(1.-pale);
  light+=vec3(.074,.07,.07)*pale*dark+.12*milk;
  // 映り込み。左上の広い窓、右奥の縁、右の細い帯
  float rough=mix(mix(.57,.235,gloss),.31,metal),power=mix(65.,3.,rough);
  float left=pow(max(0.,dot(r,normalize(vec3(-.6,.8,.35)))),1.5*power);
  float right=pow(max(0.,dot(r,normalize(vec3(1.,.55,-.42)))),power);
  float strip=pow(max(0.,dot(r,normalize(vec3(.8,.22,.4)))),4.*power);
  float edge=pow(1.-clamp(n.z,0.,1.),3.);
  float shine=(.64*left+.65*right+.24*strip)*pow(1.-rough,3.)+.14*edge;
  shine+=2.5*spot(n,KEY,rough)*lit+2.35*spot(n,RIM,rough);
  vec3 tone=mix(WARM,COOL,smoothstep(-.45,.45,r.x));
  float room=.68+.3*r.y+1.35*left+1.1*right+strip+.22*sin(10.*r.y);
  return mix(body*light+shine*tone,paint*max(0.,room+shine)*tone,.8*metal)*shade;
}
void main(){
  vec3 v=normalize(cameraPosition-W);
  float side=dot(M,v)<0.?-1.:1.;
  vec3 facing=normalize(M)*side,n=facing,m=normalize(N)*side,albedo=ink*.95;
  float rough=film.x,metal=film.y,gloss=min(1.,film.z),shining=film.z-gloss,turn=6.283*fract(grain(gl_FragCoord.xy)+seed);
  float wide=fract(grain(gl_FragCoord.yx+vec2(37.,11.))+seed*1.3247);
  bool print=film.w>900.;
  float cover=1.;
  #ifdef LABEL
  cover=texture2D(label,place).a;
  if(cover<.02)discard;
  #endif
  // つや消しの手ざわり。小さく写るときは消える
  float fine=1.-smoothstep(.25,.7,length(fwidth(P)));
  bool matte=gloss<.5&&metal<.5&&!print;
  if(matte&&fine>0.){
    vec2 e=vec2(.12,0.);
    float h=relief(P,feel);
    vec3 slope=(vec3(relief(P+e.xyy,feel),relief(P+e.yxy,feel),relief(P+e.yyx,feel))-h)/e.x;
    n=normalize(n-(slope-n*dot(n,slope))*fine);
    if(feel>.5&&feel<1.5)albedo*=1.+.35*(h-.1)*fine;
    if(feel>2.5&&feel<3.5)albedo*=1.-smoothstep(0.,-.2,h)*.22*fine;
  }
  // へこみの内側へ傾いた面と、底にたまる薄い影
  if(push.w!=0.){
    vec3 off=(W-dent.xyz)/dent.w;
    float hollow=max(0.,1.-dot(off,off));
    vec3 slope=-4.*push.w/dent.w*hollow*off;
    n=normalize(n+slope-n*dot(n,slope));
    albedo*=1.-.45*hollow*hollow*max(0.,push.w/dent.w);
  }
  // 焼きむら
  if(feel>2.5&&feel<3.5)albedo*=mix(vec3(1.),vec3(.93,.8,.62),smoothstep(.42,.78,cloud(P*.075+3.)*.75+cloud(P*.3)*.25));
  vec3 p=(P-center)/reach+m*.8/reach;
  // 空の光は動かす前の位置で、主照明はいまの位置で、さえぎる物を調べる
  float ndl=max(0.,(dot(n,lampN[0])+.1)/1.1);
  float lit=ndl>0.?keyLight((W-center+facing*.8)/reach,facing,turn):0.;
  #ifdef ENAMEL
  // まわりの部品にふさがれた割合だけ、広く淡く沈める。淡い影なので、向きは1つおきに調べる
  float blocked=0.,all=0.;
  for(int i=0;i<${VIEWS};i+=2){
    vec3 d=dirs[i];
    float c=max(0.,dot(n,d));
    if(c==0.||dot(m,d)<.08)continue;
    float a=turn+float(i)*2.39996;
    vec2 shake=(.3+1.8*sqrt(fract(wide+float(i)*.618034)))/reach*vec2(cos(a),sin(a));
    blocked+=c*smoothstep(.004,.02,peek(atlas,${GRID}.,i,d,p,m,shake).w);all+=c;
  }
  vec3 color=enamel(n,albedo/.95,gloss,metal,lit,crevice(turn)*(1.-.18*blocked/max(1.,all)));
  color=mix(color,ink*1.08,shining*.62);
  #else
  float nv=max(.001,dot(n,v)),edge=pow(1.-nv,5.);
  // つやの面のわずかな波打ち
  vec3 sway=vec3(cloud(P*.12),cloud(P*.12+31.),cloud(P*.12+67.))-.5;
  vec3 r=reflect(-v,normalize(n+sway*.045*max(gloss,metal)));
  vec3 soft=vec3(0.),mirror=vec3(0.);
  vec3 own=bounce(ink);
  float open=0.,all=0.;
  for(int i=0;i<${VIEWS};i++){
    vec3 d=dirs[i];
    float c=max(0.,dot(n,d)+.12)/1.12,k=max(0.,dot(r,d));
    k*=k;k*=k;k*=k;k*=k;
    if(c+k<.004)continue;
    // 面とほぼ平行な方向は奥行きの差が読めないので、自分の色の照り返しとみなす
    float clean=smoothstep(.02,.14,dot(m,d));
    if(clean<=0.){soft+=c*own;continue;}
    float a=turn+float(i)*2.39996;
    vec2 shake=(.3+1.8*sqrt(fract(wide+float(i)*.618034)))/reach*vec2(cos(a),sin(a));
    vec4 s=peek(atlas,${GRID}.,i,d,p,m,shake);
    float shut=smoothstep(.004,.02,s.w);
    // 映り込む方向は、画素ごとのばらつきが模様に見えないよう、まわりも見てならす
    if(k>.1&&gloss+metal>.5){
      for(int j=1;j<4;j++){
        shake=vec2(-shake.y,shake.x);
        vec4 t=peek(atlas,${GRID}.,i,d,p,m,shake*(1.+.25*float(j)));
        s.rgb+=t.rgb;shut+=smoothstep(.004,.02,t.w);
      }
      s.rgb*=.25;shut*=.25;
    }
    vec3 sky=rads[i];
    if(d.y<0.&&shut<1.)sky*=floorLight(P,d);
    vec3 got=mix(own,mix(sky,bounce(s.rgb),shut),clean);
    soft+=c*got;mirror+=k*shut*s.rgb*.5;open+=k*(1.-shut);all+=k;
  }
  soft*=${(4 / VIEWS / 1.05).toFixed(5)};mirror/=max(.001,all);open/=max(.001,all);
  vec3 light=soft+vec3(1.,.997,.99)*.8*ndl*lit;
  // 樹脂の中で光が回るので、暗い所ほど色が濃くなる
  albedo=pow(albedo,1.+.55*(1.-clamp(light,0.,1.))*(1.-metal));
  vec3 color;
  #ifdef CLEAR
  // 透ける樹脂。色の濃い樹脂ほど向こうが見えにくく、ふちほど厚く見える
  float rim=pow(1.-nv,2.2),dense=smoothstep(.3,.85,1.-dot(ink,vec3(.2126,.7152,.0722)));
  vec3 shell=mix(albedo,albedo*albedo*.42,rim)*(.72+.28*light);
  float body=min(.96,mix(.035,.55,rim)+dense*.85);
  vec3 shine=studio(r,P,.02)*(.075+.6*edge)*step(0.,side)*open;
  #ifdef CUP
  // コップの縁に、左右の光が細い帯で映る
  vec3 reflected=mat3(viewMatrix)*r;
  float band=exp(-pow(abs(reflected.x+.84)*12.,2.));
  shine+=vec3(.88,.94,1.)*pow(1.-nv,3.)*.22+vec3(1.,.97,.91)*band*.075*step(0.,side);
  #endif
  cover=min(1.,body+max(shine.r,max(shine.g,shine.b))*.8);
  color=(shell*body+shine)/cover;
  #else
  vec3 f0=mix(vec3(.04),albedo,metal);
  float b=mix(rough,.03,gloss);
  vec3 f=f0+(1.-f0)*edge*mix(1.-b,1.,gloss)*(1.-metal)*.8;
  vec3 seen=mix(mirror,studio(r,P,b)+metal*.32,open);
  if(print)f*=.45;
  color=albedo*(1.-metal)*light*(1.-f)+seen*f*mix(.75,1.,max(gloss,metal));
  #endif
  #endif
  // 光る所は、内から照らされたように、丸みの明暗を残して自分の色のまま明るくなる
  color=mix(color,pow(ink*.95,vec3(.92))*.75+color*.75,glow);
  gl_FragColor=vec4(develop(color)*cover,cover);
}`

export type SurfaceUniforms = Stage & {
  /** 動かす前の置き場所 */
  rest: T.IUniform<T.Matrix4>
  /** 光っている強さ */
  glow: T.IUniform<number>
  label?: T.IUniform<T.Texture>
}

/** 部品の面。clear は透ける樹脂、label のあるものは文字の印刷 */
export function surfaceMaterial(uniforms: SurfaceUniforms, clear: boolean, prize: boolean) {
  const label = uniforms.label !== undefined
  const layered = clear || label
  return new T.ShaderMaterial({
    uniforms,
    defines: { ...(prize && (clear ? { CUP: 1 } : { ENAMEL: 1 })), ...(clear && { CLEAR: 1 }), ...(label && { LABEL: 1 }) },
    vertexShader: surfaceVertex,
    fragmentShader: surfaceFragment,
    side: clear ? T.DoubleSide : T.FrontSide,
    // 透ける樹脂は、奥の面、手前の面の順に描く
    forceSinglePass: false,
    transparent: layered,
    depthWrite: !layered,
    polygonOffset: label,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
    blending: layered ? T.CustomBlending : T.NoBlending,
    blendSrc: T.OneFactor,
    blendDst: T.OneMinusSrcAlphaFactor,
  })
}

/** 面の高さを、カメラの方を正に、画面の幅を単位にして記録する。緩い曲面に縞が出ないよう、上位と下位の2色に分ける */
export const heightMaterial = (stage: Stage) =>
  new T.ShaderMaterial({
    uniforms: stage,
    vertexShader: `${PRESS}
attribute vec4 coat;uniform vec3 center;uniform float span;varying float h;
void main(){
  vec4 w=modelMatrix*vec4(position,1.);
  w.xyz=pressed(w.xyz);
  h=.5+.25*(mat3(viewMatrix)*(w.xyz-center)).z/span;
  gl_Position=coat.x<.15||coat.w>900.?vec4(2.,2.,2.,1.):projectionMatrix*viewMatrix*w;
}`,
    fragmentShader: 'varying float h;void main(){float t=h*255.;gl_FragColor=vec4(floor(t)/255.,fract(t),0.,1.);}',
  })

/** 品が落とす影だけを描く床。影の無い所は透ける */
export const floorMaterial = (stage: Stage) =>
  new T.ShaderMaterial({
    uniforms: stage,
    vertexShader: `uniform float spread;varying vec3 P;varying vec2 at;varying vec4 film;
void main(){P=position*spread;at=position.xz;vec4 w=vec4(P.x,-.05,P.z,1.);film=gl_Position=projectionMatrix*viewMatrix*w;}`,
    fragmentShader: `${EXPOSE}
uniform float room,lift;
varying vec3 P;varying vec2 at;varying vec4 film;
void main(){
  vec2 e=abs(film.xy/film.w)*vec2(room,1.);
  // 離れるほど、接した所の影が薄く広がる
  vec4 g=texture2D(ground,at/(1.+1.2*lift)*.5+.5);
  g.rgb=mix(g.rgb,vec3(1.),min(.6,3.4*lift));g.a*=max(0.,1.-5.*lift);
  float lit=keyLight((P+vec3(0.,.1,0.)-center)/reach,vec3(0.,1.,0.),6.283*fract(grain(gl_FragCoord.xy)+seed)),shut=1.-g.r;
  // 底に接する所を締め、離れた所のうすいもやは残さない
  float dark=.55*smoothstep(.3,1.,shut)+.13*(1.-lit)*smoothstep(.12,.4,shut);
  vec3 c=vec3((1.-dark)*(1.-.72*(1.-pow(1.-min(1.,g.a),1.9))));
  c=mix(vec3(1.),c,smoothstep(1.,.74,e.x)*smoothstep(1.,.84,e.y)*smoothstep(.98,.72,length(at)));
  c=develop(c)/develop(vec3(1.));
  float k=1.-min(c.r,min(c.g,c.b));
  gl_FragColor=vec4(c-(1.-k),k);
}`,
    blending: T.NoBlending,
  })
