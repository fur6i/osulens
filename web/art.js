// One drawing for the preview, clipboard and PNG.
export const colors = {
  Lagoon:['#79f1d4','#257a78','#0a242b'],
  Iris:['#c9acff','#7454ba','#211539'],
  Solar:['#ffbd87','#b95b45','#311722'],
  Glacier:['#a6d9ff','#3e75b2','#0c1a31']
}
const tau = Math.PI*2
function circle(c,x,y,r,color) {
  c.beginPath()
  c.arc(x,y,r,0,tau)
  c.fillStyle = color
  c.fill()
}
function line(c,x,y,x2,y2,color,width=2) {
  c.beginPath()
  c.moveTo(x,y)
  c.lineTo(x2,y2)
  c.lineWidth = width
  c.strokeStyle = color
  c.stroke()
}
function orbit(c,x,y,w,h,angle,color,width=2) {
  c.beginPath()
  c.ellipse(x,y,w,h,angle,0,tau)
  c.strokeStyle = color
  c.lineWidth = width
  c.stroke()
}
function label(c,value,x,y,size,color,weight=500,width=1100) {
  c.font = `${weight} ${size}px "Segoe UI Variable Display","Segoe UI",sans-serif`
  c.fillStyle = color
  c.fillText(value,x,y,width)
}

// Original line engraving. The seed keeps the sky still while editing.
function landscape(c,[light,mid,dark]) {
  let seed = 42
  const random = () => (seed = seed*16807%2147483647)/2147483647
  c.fillStyle = dark
  c.fillRect(0,0,1200,320)
  for (let i=0;i<380;i++) {
    const x = random()*1200, y = random()*300
    c.globalAlpha = .25+random()*.7
    circle(c,x,y,.5+random()*1.5,'white')
    if (i%37===0) {
      line(c,x-7,y,x+7,y,light,1.8)
      line(c,x,y-7,x,y+7,light,1.8)
    }
  }
  c.globalAlpha = 1
  const x = 875, y = 174
  for (const r of [135,166,224,312]) orbit(c,x,y,r,r,0,light+'54',1.5)
  for (const r of [274,291,326]) orbit(c,x,y,r,r*.18,-.34,light+'aa',1.5)
  circle(c,x,y,116,light)
  c.save()
  c.clip()
  for (let i=0;i<35;i++) {
    const off = i*6
    line(c,730,224-off,1000,360-off,mid,Math.max(1,6-i*.17))
  }
  c.restore()
  orbit(c,x,y,326,59,-.34,'#ffffffcd',2)
  circle(c,581,275,7,'white')
  // Different summit profiles share a fine contour line texture.
  for (let layer=0;layer<3;layer++) {
    const ridge = (x,k) => 172 + layer*47 + k*4 +
      42*Math.sin(x*.006+layer*2.35+k*.03)+24*Math.cos(x*.012+layer+k*.016)
      + 10*Math.sin(x*.025+layer*5+k*.07)+4*Math.cos(x*.055+k*.16)
    for (let k=0;k<52;k++) {
      c.beginPath()
      for (let x=0;x<=1200;x+=4) c.lineTo(x,ridge(x,k))
      if (!k) {
        c.lineTo(1200,340)
        c.lineTo(0,340)
        c.fillStyle = [mid,dark,'#0c1012'][layer]
        c.fill()
      }
      c.strokeStyle = light + (k ? ['63','87','55'][layer] : 'ee')
      c.lineWidth = k ? 1.3 : 2.5
      c.stroke()
    }
  }
}

export function cover(c,bitmap,x,y,w,h,focus=.5) {
  const scale = Math.max(w/bitmap.width,h/bitmap.height)
  const dx = (bitmap.width-w/scale)*.5
  const dy = (bitmap.height-h/scale)*focus
  c.drawImage(bitmap,dx,dy,w/scale,h/scale,x,y,w,h)
}

function symbol(c,key,x,y,color) {
  c.save()
  c.translate(x,y)
  c.lineCap = 'round'
  if (key === 'aim') {
    orbit(c,0,0,15,15,0,color,3)
    circle(c,0,0,4,color)
    for (let i=0;i<4;i++) { line(c,0,11,0,20,color,3); c.rotate(tau/4) }
  } else if (key === 'streams') {
    for (let i=0;i<3;i++) {
      c.beginPath()
      c.moveTo(-18,i*10-10)
      c.bezierCurveTo(-4,i*10-27,4,i*10+7,18,i*10-10)
      c.strokeStyle = color
      c.lineWidth = 3
      c.stroke()
    }
  } else if (key === 'bursts') {
    c.strokeStyle = color
    c.lineWidth = 3
    c.lineJoin = 'round'
    c.stroke(new Path2D('M4 -18L-14 3H-2L-5 18L14 -4H2Z'))
  } else {
    const points = [[-16,9],[-6,-12],[7,10],[16,-8]]
    for (let i=1;i<4;i++) line(c,...points[i-1],...points[i],color,3)
    for (const p of points) circle(c,...p,4,color)
  }
  c.restore()
}

export function drawCard(canvas,settings,images,stats,rows) {
  const c = canvas.getContext('2d')
  const palette = colors[settings.color]
  const [light,mid,dark] = palette
  const white = '#f6f7fa', muted = '#b0b4bc'
  c.clearRect(0,0,1200,780)
  c.save()
  c.beginPath()
  c.roundRect(2,2,1196,776,42)
  c.clip()
  c.fillStyle = '#0c1012'
  c.fillRect(0,0,1200,780)
  c.save()
  c.beginPath()
  c.rect(0,0,1200,306)
  c.clip()
  if (images.banner) cover(c,images.banner,0,0,1200,306,settings.focus/100)
  else landscape(c,palette)
  c.restore()
  line(c,0,306,1200,306,light+'70')
  circle(c,165,322,116,'#0c1012')
  circle(c,165,322,106,light)
  circle(c,165,322,101,dark)
  c.save()
  c.clip()
  if (images.avatar) cover(c,images.avatar,64,221,202,202)
  else {
    for (let i=0;i<13;i++) orbit(c,165,322,119-i*3,80-i*3,-.67,mid,1.5)
    circle(c,165,322,64,dark)
    c.textAlign = 'center'
    label(c,Array.from(settings.name)[0]?.toUpperCase() ?? '',165,354,96,light,650,110)
  }
  c.restore()
  label(c,settings.name,307,396,76,white,650,816)
  label(c,`osu!standard    /    ${stats.mods ?? 'All mods'}`,310,445,29,muted)
  line(c,60,482,1140,482,'#30363a')
  for (const [i,row] of rows.entries()) {
    const x = 62+i*276
    if (i) line(c,x-34,519,x-34,638,'#30363a')
    symbol(c,row.key,x+20,539,light)
    label(c,row.title,x+56,551,34,'#d3d6dc',500)
    label(c,row.number,x,632,66,white,600,154)
    const offset = Math.min(154,c.measureText(row.number).width)
    if (row.unit === '★') {
      c.save()
      c.translate(x+offset+33,608)
      c.beginPath()
      for (let j=0;j<10;j++) {
        const r = j%2 ? 10 : 22
        c.lineTo(r*Math.sin(j*tau/10),-r*Math.cos(j*tau/10))
      }
      c.fillStyle = light
      c.fill()
      c.restore()
    } else if (row.unit) label(c,row.unit,x+offset+12,630,28,light,600)
  }
  line(c,60,677,1140,677,'#30363a')
  orbit(c,86,727,23,23,0,white,3)
  orbit(c,80,733,14,14,0,white,3)
  circle(c,95,718,6,light)
  label(c,'osu!lens',124,739,36,white,600)
  c.textAlign = 'right'
  const count = stats.maps.length
  label(c,`Replay estimates    /    ${count} ${count === 1 ? 'map' : 'maps'}`,1138,738,28,muted)
  c.restore()
  c.beginPath()
  c.roundRect(2,2,1196,776,42)
  c.strokeStyle = light+'99'
  c.lineWidth = 4
  c.stroke()
}
