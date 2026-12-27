'use strict'
const layerChoices=new Map()
let record=null, mine=null, serial=0
const indices=Array.from({length:128},(_,i)=>String(i+1).replace(/\d/g,d=>'₀₁₂₃₄₅₆₇₈₉'[+d]))
const esc=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;')
const shorten=(s,n=12)=>s.length>n?s.slice(0,n-1)+'…':s
const number=v=>Number.isFinite(v)&&Math.abs(v)<=1e60&&(v===0||Math.abs(v)>=1e-60)
function ensure(ok,message){if(!ok)throw Error(message)}
function stringField(v,label,max=150){
  ensure(typeof v==='string'&&v.trim()&&v.length<=max&&!/[\x00-\x1f]/.test(v),label+' must be text of 1–'+max+' characters.')
  return v.trim()
}
function legacy(r){
  const prob=[r.cleanProb,r.perturbedProb]
  ensure(prob.every(v=>Array.isArray(v)&&v.length===10&&v.every(number))&&r.layers.length===6,'Use a LayerScope activation export or a version 1 run.')
  const thumbnails=[r.clean,r.perturbed].map(v=>{
    ensure(Array.isArray(v)&&v.length===64&&v.every(number),'Expected an 8 × 8 input.')
    return Array.from({length:64*64*3},(_,k)=>Math.round(255*v[Math.floor(k/1536)*8+Math.floor(k/24)%8]))
  })
  const layers=r.layers.map((z,i)=>{
    const [h,w,c]=[[8,8,8],[8,8,12],[4,4,12],[4,4,16],[8,8,1],[5,2,1]][i]
    ensure([z?.clean,z?.perturbed].every(v=>Array.isArray(v)&&v.length===h*w*c&&v.every(number)),'Invalid activations at layer '+(i+1))
    const delta=z.clean.map((v,k)=>Math.abs(v-z.perturbed[k])),linf=Math.max(...delta)
    const ch=delta.indexOf(linf)%c,channel=v=>v.filter((_,j)=>j%c===ch)
    return {name:z.name,shape:z.shape,l2:Math.hypot(...delta),linf,map:{rows:h,cols:w,clean:channel(z.clean),perturbed:channel(z.perturbed),delta:channel(delta),description:c===1?'All units':'Peak channel '+(ch+1)}}
  })
  return {version:1,model:'Digits CNN',method:stringField(r.method,'Method')+' · ε = '+(number(r.epsilon)?r.epsilon:'unknown'),thumbnails,layers,predictions:prob.map(p=>({label:String(argmax(p)),score:Math.max(...p)})),note:'Distances recomputed from the full activation arrays in the original LayerScope export.'}
}
function validate(raw){
  ensure(raw&&Array.isArray(raw.layers)&&raw.layers.length>=2&&raw.layers.length<=128,'Provide a layers array with 2–128 recorded outputs.')
  const r=raw.version===undefined&&raw.cleanProb?legacy(raw):raw
  ensure(r.version===1,'Expected version 1. Download the sample JSON for the format.')
  const model=stringField(r.model,'Model'),method=stringField(r.method,'Method'),note=r.note?stringField(r.note,'Note',1500):''
  let predictions=null,thumbnails=null
  if(r.predictions!==undefined){
    ensure(Array.isArray(r.predictions)&&r.predictions.length===2,'Include two predictions or omit predictions.')
    predictions=r.predictions.map(p=>{
      ensure(number(p?.score)&&p.score>=0&&p.score<=1,'Prediction scores must lie between 0 and 1.')
      return {score:p.score,label:stringField(p.label,'Class label',250)}
    })
  }
  if(r.thumbnails!==undefined){
    ensure(Array.isArray(r.thumbnails)&&r.thumbnails.length===2&&r.thumbnails.every(arr=>Array.isArray(arr)&&arr.length===12288&&arr.every(v=>Number.isInteger(v)&&v>=0&&v<=255)),'Thumbnails must be two 64 × 64 RGB arrays of bytes.')
    thumbnails=r.thumbnails
  }
  const layers=r.layers.map((z,i)=>{
    const key='Layer '+(i+1)
    ensure(z&&typeof z==='object',key+' is missing.')
    const name=stringField(z.name,key+' name',240),{shape,l2,linf}=z
    ensure(Array.isArray(shape)&&shape.length&&shape.length<=8&&shape.every(x=>Number.isSafeInteger(x)&&x>=1&&x<=1e9),key+' needs a shape array of positive dimensions.')
    ensure(number(l2)&&number(linf)&&linf>=0&&l2>=0,key+' needs finite, nonnegative l2 and linf distances.')
    ensure(linf<=l2*1.0001&&l2<=linf*Math.sqrt(shape.reduce((a,b)=>a*b,1))*1.0001,key+' has inconsistent norms. Check the shape and use full tensor norms.')
    let map
    if(z.map!==undefined){
      const m=z.map
      ensure(m&&[m.rows,m.cols].every(n=>Number.isInteger(n)&&n>=1&&n<=16)&&[m.clean,m.perturbed,m.delta].every(v=>Array.isArray(v)&&v.length===m.rows*m.cols&&v.every(number))&&m.delta.every(v=>v>=0),key+' needs matching numeric preview arrays up to 16 × 16 and nonnegative deltas.')
      map={rows:m.rows,cols:m.cols,clean:m.clean,perturbed:m.perturbed,delta:m.delta,description:stringField(m.description,key+' map description',300)}
    }
    return {name,shape,l2,linf,map}
  })
  return {model,method,note,predictions,thumbnails,layers,raw}
}
function previewURL(v){
  const c=document.createElement('canvas');c.width=c.height=64
  const g=c.getContext('2d'),im=g.createImageData(64,64)
  for(let k=0;k<4096;k++){im.data.set(v.slice(k*3,k*3+3),4*k);im.data[4*k+3]=255}
  g.putImageData(im,0,0);return c.toDataURL()
}
function savedLabel(i){
  const name=record.layers[i].name.replace(/^encoder.layers.encoder_layer_(\d+)$/,(_,j)=>'Block '+(+j+1))
  return esc(shorten(name,12))
}
function geometry(){
  let n=record?record.layers.length:6,W=1200+Math.max(0,n-6)*152
  return {n,W,xs:Array.from({length:n},(_,i)=>215+i*(W-440)/(n-1))}
}
function savedEnds(j,y,col,W){
  const pred=record.predictions?.[j],img=record.imgs?.[j]
  let t=img?`<rect x="24" y="${y-39}" width="78" height="78" rx="6" fill="white" stroke="${col}" stroke-width="2"/><image x="27" y="${y-36}" width="72" height="72" href="${img}"/>`:`<circle cx="95" cy="${y}" r="10" fill="${col}"/>`
  t+=txt(63,y+(img?60:32),j?'Perturbed':'Clean',15,col,600)
  t+=`<circle cx="${W-122}" cy="${y}" r="4" fill="${col}"/>`
  if(pred)t+='<g>'+txt(W-60,y-7,esc(shorten(pred.label,13)),15,col,600)+txt(W-60,y+18,(pred.score*100).toFixed(1)+'%',16,ink,550)+'</g>'
  else t+=txt(W-62,y+6,j?'Perturbed':'Clean',15,col)
  return t
}
function setMode(r){
  serial++;stopReplay()
  const key=z=>z?.key||(!z?'live':'mine')
  layerChoices.set(key(record),{sel,channel})
  record=r
  const saved=layerChoices.get(key(r))
  sel=Math.min(saved?.sel??1,(r?.layers.length||6)-1)
  channel=saved?.channel??-1
  const own=!!r&&r===mine,example=!!r&&!own
  $('#notice').textContent=''
  $('#mineTab').hidden=!mine
  $('.controls').hidden=!!r;$('.savedControls').hidden=!example;$('#mine').hidden=!own
  $('#reset').hidden=!!r;$('#protocol').hidden=!r
  $('#jsonTitle').textContent=r?'Recorded run':'Activations'
  $('#sceneNote').textContent=r?'Select a layer to see its recorded values':'Select a layer to inspect its activations'
  $('.model').textContent=r?shorten(r.model,28)+' · '+r.layers.length+' outputs':'Digits CNN · 98.3% test accuracy'
  $('#diagram').style.minWidth=(geometry().W*.78)+'px'
  $('.pan').scrollLeft=0
  if(!r){update();return}
  if(!r.imgs&&r.thumbnails)r.imgs=r.thumbnails.map(previewURL)
  $('#alt').textContent='Perturbed'
  if(own){
    $('#filename').textContent=r.filename
    $('#localInfo').textContent=r.model+' · '+r.method+' · Local file'
  }
  $('#meta').textContent=[r.model,r.method,r.note].filter(Boolean).join(' · ')
  $('#endpoints').textContent='The ratio compares '+r.layers.at(-1).name+' with '+r.layers[0].name+'. The distances use all tensor elements. Tensor size and activation scale affect these values. '+(r.predictions?r.predictions.map((p,j)=>(j?'Perturbed':'Clean')+' prediction: '+p.label+' ('+(100*p.score).toFixed(2)+'%)').join(' · '):'')
  $('#credit').textContent=typeof r.raw.source==='string'?r.raw.source.slice(0,400):''
  if(example){
    const flower=$('#scene').value==='flower'
    $('#credit').innerHTML='Image adapted from '+(flower?'<a href="https://www.flickr.com/photos/vultilion/6056698931/">vultilion</a>':'<a href="https://www.flickr.com/photos/danielbuechele/6061409035/">danielbuechele</a>')+' via scikit-learn (<a href="https://creativecommons.org/licenses/by/2.0/">CC BY 2.0</a>). Resized to '+(r.model==='ResNet-50'?232:256)+' on the short side, center-cropped to 224, perturbed and reduced to thumbnails. These demonstrations use the model’s own prediction as reference, without ground-truth labels.'
  }
  draw()
}
async function loadExample(){
  const token=++serial
  const url='examples/'+['arch','scene','attack'].map(k=>$('#'+k).value).join('-')+'.json'
  $('#notice').textContent='Loading recorded activations…'
  try{
    const response=await fetch(url)
    if(!response.ok)throw Error('Example unavailable')
    const r=validate(await response.json())
    if(token===serial){r.key=exampleKey();setMode(r)}
  }catch(e){
    if(token!==serial)return
    navigate('/',true);$('#notice').textContent='Could not load the example. Try again. '+e.message
  }
}
function inspectSaved(){
  const L=record.layers[sel],m=L.map
  $('#steps').innerHTML='<select aria-label="Recorded layer">'+record.layers.map((z,i)=>`<option value="${i}" ${i===sel?'selected':''}>${i+1}. ${savedLabel(i)}</option>`).join('')+'</select>'
  $('#steps select').onchange=e=>{pick(+e.target.value);centerLayer()}
  $('#layerInfo').innerHTML='<b>'+esc(L.name)+'</b><span>'+L.shape.join(' × ')+'</span><strong>d'+indices[sel]+' = '+fmt(ds[sel].d)+'</strong>'
  $('#maps').innerHTML=''
  $('#hint').innerHTML='<p>ℓ₂ = '+L.l2.toPrecision(6)+' &nbsp; · &nbsp; ℓ∞ = '+L.linf.toPrecision(6)+'</p>'
  if(!m){$('#hint').innerHTML+='<p>This layer includes distances only. Enable maps in the exporter to see activation previews.</p>';return}
  const lo=Math.min(0,...m.clean,...m.perturbed),hi=Math.max(0,...m.clean,...m.perturbed)
  $('#hint').innerHTML+='<p>'+esc(m.description)+' · '+m.rows+' × '+m.cols+' preview. Shared activation scale. The third map shows mean absolute change per cell.</p><span id="values"></span>'
  ;[m.clean,m.perturbed,m.delta].forEach((v,t)=>{
    const div=document.createElement('div');div.className='map'
    div.innerHTML='<canvas width="320" height="320"></canvas>'+['Clean','Perturbed','Mean |Δ|'][t]
    $('#maps').append(div)
    const cv=div.firstChild,g=cv.getContext('2d'),w=320/m.cols,h=320/m.rows
    const low=t===2?[255,241,232]:[255,248,221],high=t===2?[206,53,19]:[130,65,14]
    v.forEach((q,i)=>{
      let z=t===2?q/(Math.max(...m.delta)||1):(q-lo)/(hi-lo||1)
      g.fillStyle='rgb('+low.map((a,j)=>Math.round(a+(high[j]-a)*z)).join(',')+')'
      g.fillRect(i%m.cols*w,Math.floor(i/m.cols)*h,w-1,h-1)
    })
    cv.onpointermove=e=>{
      let k=Math.min(m.rows-1,Math.floor(m.rows*e.offsetY/cv.clientHeight))*m.cols+Math.min(m.cols-1,Math.floor(m.cols*e.offsetX/cv.clientWidth))
      if(k>=0)$('#values').textContent='Cell '+(k+1)+' · '+[m.clean,m.perturbed,m.delta].map(arr=>arr[k].toPrecision(4)).join('  /  ')
    }
  })
}
function centerLayer(){
  const pan=$('.pan'),{xs,W}=geometry()
  if(pan.scrollWidth>pan.clientWidth)pan.scrollLeft=xs[sel]/W*pan.scrollWidth-pan.clientWidth/2
}
function initRecords(){
  $('#forget').onclick=()=>{mine=null;layerChoices.delete('mine');$('#filename').textContent=$('#localInfo').textContent=$('#meta').textContent=$('#endpoints').textContent='';navigate('/')}
  for(const k of ['arch','scene','attack'])$('#'+k).onchange=()=>navigate('/examples/?run='+exampleKey(),true)
  for(const a of all('a[download]'))a.onclick=async e=>{
    e.preventDefault()
    const msg=a.textContent
    try{
      const res=await fetch(a.href)
      if(!res.ok)throw Error()
      const blob=await res.blob()
      const link=document.createElement('a')
      link.href=URL.createObjectURL(blob)
      link.download=a.download
      link.click()
      setTimeout(()=>URL.revokeObjectURL(link.href),3000)
    }catch{a.textContent='Download failed. Try again.';setTimeout(()=>a.textContent=msg,3000)}
  }
  $('#getExample').onclick=()=>$('#json').click()
  $('#browse').onclick=()=>$('#file').click()
  async function read(files){
    if(!files.length)return
    const f=files[0]
    try{
      ensure(files.length===1&&/\.json$/i.test(f.name),'Choose a single .json file.')
      ensure(f.size<=10*1024*1024,'This file exceeds 10 MiB. Export fewer layers or omit previews.')
      const raw=JSON.parse((await f.text()).replace(/^\uFEFF/,''))
      const r=validate(raw)
      r.filename=f.name;layerChoices.delete('mine')
      mine=r;navigate('/run/')
    }catch(e){$('#error').textContent=e instanceof SyntaxError?'This file is not valid JSON. Check the sample format.':e.message}
    finally{$('#file').value=''}
  }
  $('#file').onchange=e=>read(e.target.files)
  const drop=$('#drop')
  drop.ondragover=e=>{e.preventDefault();drop.classList.add('over')}
  drop.ondragleave=()=>drop.classList.remove('over')
  drop.ondrop=e=>{e.preventDefault();drop.classList.remove('over');read(e.dataTransfer.files)}

}
function saveDistances(){
  const quote=t=>'"'+String(t).replace(/^([=+@-])/,"'$1").replaceAll('"','""')+'"'
  const end=record.layers.at(-1),first=record.layers[0]
  download('csv',['model,method,index,layer,shape,l2,linf,ratio_l2,ratio_linf',...record.layers.map((z,i)=>[quote(record.model),quote(record.method),i+1,quote(z.name),quote(z.shape.join('x')),z.l2,z.linf,first.l2?end.l2/first.l2:'',first.linf?end.linf/first.linf:''].join(','))].join('\n'),'text/csv')
}
function saveFigure(){
  const {W}=geometry(),width=W+60
  let out=svgStart(width,717).replace('viewBox','width="'+width+'" height="717" viewBox')+'<rect width="100%" height="100%" fill="white"/>'
  out+=txt(30,44,'Adversarial noise amplification',28,ink,650,'start')+txt(30,76,esc(shorten(record.model,42)+' · '+shorten(record.method,60)+' · '+(inf?'ℓ∞':'ℓ₂')+' distance'),17,soft,400,'start')
  out+=diagram().replace('<svg ','<svg x="30" y="93" width="'+W+'" height="339" ')+chart().replace('<svg ','<svg x="562" y="475" width="645" height="215" ')
  out+=txt(50,510,'Layer-wise deviation',23,ink,600,'start')+txt(50,555,'Net amplification    '+(beta===null?'undefined':fmt(beta)+'×'),26,accent,600,'start')+txt(50,594,'dᵢ = ‖aᵢ(x′) − aᵢ(x)‖'+(inf?'∞':'₂')+'      β = d'+indices[ds.length-1]+' / d₁',21,ink,500,'start')+txt(50,636,'Linear gaps show distances over all tensor elements.',16,soft,400,'start')+txt(50,661,'Dots show preview values relative to each layer’s peak.',16,soft,400,'start')+txt(1200,464,log?'Log scale':'Linear scale',15,soft,400,'end')
  if(typeof record.raw.source==='string')out+=txt(50,700,esc(shorten(String(record.raw.source),150)),14,soft,400,'start')
  return out+'</svg>'
}
