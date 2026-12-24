// Фон главной: размытые пятна цвета, которые медленно плавают и перетекают.
//
// Снизу лежит неподвижная картинка bg-*.webp, она видна сразу. Поверх неё те же
// пятна рисует WebGL. Первый его кадр совпадает с картинкой, поэтому появление
// незаметно. Нет WebGL или на телефоне отключено движение — остаётся картинка.
//
// Бережём батарею: холст маленький, 30 кадров в секунду, а пока приложение
// свёрнуто или открыта шторка либо меню (они запирают прокрутку страницы),
// не рисуем вовсе.

import { useEffect, useRef } from 'react'

const FRAME = 1000 / 30
const PIXELS = 585 // ширина холста, как у картинки: совпадает зерно
const SPEED = 1.35 // во сколько раз быстрее формул ниже, полный круг пятна около 15 с

// Пятно: x, y в долях ширины экрана, радиусы, наклон, цвет, сила. Тень — тёмная
// складка наискосок между пятнами.
const LOOK = {
  dark: {
    base: [[27, 20, 17], [29, 21, 17], [23, 17, 14]], shade: 0.34, grain: 5,
    spots: [
      [0.02, 0.10, 0.62, 0.40, -0.35, [122, 44, 26], 0.62], [0.80, 0.02, 0.60, 0.34, 0.5, [128, 88, 26], 0.62],
      [0.42, 0.30, 0.55, 0.22, -0.45, [176, 80, 28], 0.38], [1.05, 0.55, 0.42, 0.34, 0.2, [92, 52, 20], 0.34],
      [0.10, 1.75, 0.8, 0.35, -0.3, [84, 40, 22], 0.22],
    ],
  },
  burgundy: {
    base: [[24, 10, 13], [25, 10, 14], [18, 7, 10]], shade: 0.36, grain: 5,
    spots: [
      [0.04, 0.08, 0.66, 0.42, -0.35, [128, 20, 42], 0.70], [0.84, 0.04, 0.58, 0.34, 0.5, [132, 52, 36], 0.56],
      [0.44, 0.32, 0.56, 0.22, -0.45, [164, 34, 52], 0.38], [1.05, 0.60, 0.42, 0.36, 0.2, [96, 16, 34], 0.38],
      [0.08, 1.78, 0.8, 0.36, -0.3, [88, 16, 34], 0.26],
    ],
  },
  light: {
    base: [[244, 243, 242], [243, 242, 242], [238, 238, 239]], shade: 0, grain: 4.2,
    spots: [
      [0.0, 0.08, 0.66, 0.42, -0.35, [250, 190, 158], 0.70], [0.86, 0.02, 0.60, 0.36, 0.5, [250, 216, 160], 0.72],
      [0.45, 0.32, 0.58, 0.22, -0.45, [255, 166, 120], 0.34], [1.05, 0.62, 0.44, 0.38, 0.2, [250, 206, 180], 0.45],
      [0.05, 1.75, 0.85, 0.38, -0.3, [246, 208, 186], 0.42],
    ],
  },
}

const VERTEX = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'
const FRAGMENT = `
precision highp float;
uniform vec2 size; uniform float t, shade, grain;
uniform vec3 base[3]; uniform vec4 spot[5]; uniform vec2 turn[5]; uniform vec3 tint[5];
float rnd(vec2 q){ q=fract(q*vec2(.1031,.1030)); q+=dot(q,q.yx+33.33); return fract((q.x+q.y)*q.x*7.13); }
void main(){
  vec2 p=vec2(gl_FragCoord.x,size.y-gl_FragCoord.y)/size.x;
  float u=p.x+.09*sin(3.1*p.y+1.2+t*.31)+.05*sin(5.3*p.x+2.2*p.y-t*.23);
  float v=p.y+.08*sin(2.7*p.x+.6-t*.27)+.04*sin(4.9*p.y-3.*p.x+t*.19);
  float h=clamp(p.y/2.1675,0.,1.);
  vec3 c=h<.5?mix(base[0],base[1],h*2.):mix(base[1],base[2],h*2.-1.);
  for(int i=0;i<5;i++){
    float f=float(i);
    vec2 go=vec2(sin(t*(.36+.05*f)+2.*f)-sin(2.*f), sin(t*(.29+.06*f)+1.3*f)-sin(1.3*f))*vec2(.30,.21);
    float a=turn[i].x+.35*sin(t*(.17+.03*f)), k=turn[i].y*(1.+.16*sin(t*(.41+.07*f)));
    vec2 d=vec2(u,v)-spot[i].xy-go;
    vec2 q=vec2(d.x*cos(a)+d.y*sin(a),d.y*cos(a)-d.x*sin(a))/spot[i].zw;
    c=mix(c,tint[i],k*exp(-dot(q,q)*1.15));
  }
  float s=(u*.75+v-.62-.16*sin(t*.22))/.17;
  c*=1.-shade*exp(-s*s)*exp(-p.y*1.1);
  c+=(rnd(gl_FragCoord.xy)+rnd(gl_FragCoord.yx+71.)-1.)*grain/255.;
  gl_FragColor=vec4(c,1.);
}`

function start(canvas, look) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power' })
  if (!gl) return null
  const prog = gl.createProgram()
  for (const [type, src] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const sh = gl.createShader(type)
    gl.shaderSource(sh, src); gl.compileShader(sh); gl.attachShader(prog, sh)
  }
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null
  gl.useProgram(prog)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const corner = gl.getAttribLocation(prog, 'p')
  gl.enableVertexAttribArray(corner)
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0)
  const at = name => gl.getUniformLocation(prog, name)
  const rgb = list => list.flat().map(x => x / 255)
  gl.uniform1f(at('shade'), look.shade)
  gl.uniform1f(at('grain'), look.grain)
  gl.uniform3fv(at('base'), rgb(look.base))
  gl.uniform4fv(at('spot'), look.spots.flatMap(s => s.slice(0, 4)))
  gl.uniform2fv(at('turn'), look.spots.flatMap(s => [s[4], s[6]]))
  gl.uniform3fv(at('tint'), rgb(look.spots.map(s => s[5])))
  const size = at('size')
  const time = at('t')
  return {
    resize(w, h) {
      canvas.width = PIXELS
      canvas.height = Math.round((PIXELS * h) / w)
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.uniform2f(size, canvas.width, canvas.height)
    },
    draw(t) { gl.uniform1f(time, t); gl.drawArrays(gl.TRIANGLES, 0, 3) },
    stop() { gl.getExtension('WEBGL_lose_context')?.loseContext() },
  }
}

export default function HomeBackdrop({ skin, src }) {
  const ref = useRef(null)

  useEffect(() => {
    const box = ref.current
    if (!box || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const canvas = document.createElement('canvas')
    const scene = start(canvas, LOOK[skin])
    if (!scene) return
    let raf = 0
    let last = 0
    let t = 0
    const fit = () => { scene.resize(box.clientWidth, box.clientHeight); scene.draw(t) }
    const tick = now => {
      raf = requestAnimationFrame(tick)
      const passed = now - last
      if (passed < FRAME - 4) return
      last = now
      if (document.body.style.overflow === 'hidden') return
      // После паузы продолжаем с того же места, без скачка.
      t += (Math.min(passed, 100) / 1000) * SPEED
      scene.draw(t)
    }
    // Телефон отобрал видеопамять: убираем холст, под ним картинка.
    const onLost = () => { cancelAnimationFrame(raf); canvas.remove() }
    fit()
    box.append(canvas)
    raf = requestAnimationFrame(tick)
    const watch = new ResizeObserver(fit)
    watch.observe(box)
    canvas.addEventListener('webglcontextlost', onLost)
    return () => {
      cancelAnimationFrame(raf)
      watch.disconnect()
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.remove()
      scene.stop()
    }
  }, [skin])

  return <div ref={ref} className="nh-bg" aria-hidden="true"><img key={skin} src={src} alt="" decoding="sync" /></div>
}
