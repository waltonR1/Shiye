// Opaque author colors need different foregrounds on a tinted light or dark surface.
function rgb(value:string) {
  const hex=value.trim().match(/^#([\da-f]{6})(?:ff)?$/i)?.[1]
  return hex ? [0,2,4].map(i=>parseInt(hex.slice(i,i+2),16)) : null
}
function luminance(channels:number[]) {
  return channels.reduce((sum,channel,i)=>{
    const s=channel/255
    return sum+[.2126,.7152,.0722][i]*(s<=.04045?s/12.92:((s+.055)/1.055)**2.4)
  },0)
}
export function foregroundOn(value:unknown) {
  const fill=rgb(String(value))
  // Translucent fills retain the parent foreground.
  if(!fill)return null
  const l=luminance(fill)
  return l<.179?'#ffffff':l<.20?'#000000':'#0d0d0d'
}
export function textInk(value:string) {
  const base=rgb(value)
  if(!base)return value
  const adjust=(dark:boolean)=>{
    const c=base.slice()
    // Reserve contrast for nested, lightly tinted panels.
    for(let i=0;i<24;i++){
      const l=luminance(c)
      if(dark?l>=.40:l<=.115)break
      for(let j=0;j<3;j++)c[j]=Math.round(c[j]*.9+(dark?25.5:0))
    }
    return 'rgb('+c.join(' ')+')'
  }
  return 'light-dark('+adjust(false)+', '+adjust(true)+')'
}

function parsePaint(value:string) {
  const numbers=value.match(/[\d.]+/g)?.map(Number)
  return value.startsWith('rgb')&&numbers&&numbers.length>=3 ? numbers : null
}

function readableInk(ink:number[],bg:number[]) {
  const l=luminance(bg)
  const ratio=(c:number[])=>{const f=luminance(c);return (Math.max(l,f)+.05)/(Math.min(l,f)+.05)}
  const result=ink.slice(0,3)
  const target=l>.179?0:255
  for(let i=0;i<24&&ratio(result)<5;i++){
    for(let j=0;j<3;j++)result[j]=Math.round(result[j]*.85+target*.15)
  }
  if(ratio(result)<4.5)result.fill(target)
  return 'rgb('+result.join(' ')+')'
}

// A diagram label may sit on a painted shape rather than the page surface.
export function diagramInk(svg:SVGSVGElement) {
  const layers:{shape:SVGGeometryElement;inverse:DOMMatrix;paint:number[];alpha:number}[]=[]
  const labels: [SVGTextElement,string,string][]=[]
  for(const el of svg.querySelectorAll<SVGGraphicsElement>('rect,circle,ellipse,path,polygon,text')){
    if(el.closest('defs,marker,clipPath,mask'))continue
    const matrix=el.getCTM()
    if(!matrix)continue
    const css=getComputedStyle(el)
    if(el instanceof SVGTextElement){
      const b=el.getBBox()
      const point=new DOMPoint(b.x+b.width/2,b.y+b.height/2).matrixTransform(matrix)
      const behind=layers.filter(layer=>layer.shape.isPointInFill(point.matrixTransform(layer.inverse)))
      const declared=el.closest('[fill]')?.getAttribute('fill')
      const ink=declared&&declared!=='currentColor'?parsePaint(css.fill):null
      const mode=(dark:boolean)=>{
        let bg=Array(3).fill(dark?34:252)
        for(const {paint,alpha} of behind)bg=bg.map((v,i)=>v+(paint[i]-v)*alpha)
        const fill=readableInk(ink||Array(3).fill(dark?233:13),bg)
        return {fill,back:'rgb('+bg.map(Math.round).join(' ')+')'}
      }
      const light=mode(false),dark=mode(true)
      labels.push([el,'light-dark('+light.fill+', '+dark.fill+')','light-dark('+light.back+', '+dark.back+')'])
    }else if(el instanceof SVGGeometryElement){
      const paint=parsePaint(css.fill)
      if(paint)layers.push({shape:el,inverse:matrix.inverse(),paint,alpha:(paint[3]??1)*Number(css.fillOpacity)*Number(css.opacity)})
    }
  }
  for(const [label,fill,back] of labels){
    label.style.fill=fill
    // Protect glyphs where diagram connectors or map strokes cross a label.
    if(!label.hasAttribute('stroke')){
      label.style.paintOrder='stroke fill'
      label.style.stroke=back
      label.style.strokeWidth='0.16em'
      label.style.strokeLinejoin='round'
    }
  }
}
