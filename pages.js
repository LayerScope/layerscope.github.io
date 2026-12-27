'use strict'
const views={trace:"neurons",neurons:"neurons",compare:"comparePage",visualizer:'work',examples:'work',run:'work',focus:'work',samples:'picker',method:'method',docs:'guide',guide:'guide',import:'importer',export:'exportPage'}
const titles={trace:"Output trace",neurons:"Neuron explorer",compare:"Study comparison",visualizer:'Layers',examples:'Precomputed examples',run:'My run',focus:'Focus view',samples:'Test samples',method:'Method',docs:'Docs',guide:'Docs',import:'Import data',export:'Export run'}
const exampleKey=()=>['arch','scene','attack'].map(k=>$('#'+k).value).join('-')
let lastRun='/',lastExample='/examples/',navigation=0
function navigate(path,replace=false){
  const url=new URL(path,location.origin)
  if(url.origin!==location.origin)return
  if(url.href!==location.href)history[replace?'replaceState':'pushState']({},'',url)
  renderPage()
}
async function renderPage(){
  stopReplay()
  Neurons.leave()
  const sequence=++navigation
  serial++
  const target=location.pathname.split('/').filter(Boolean)[0]||'visualizer'
  const page=Object.hasOwn(views,target)?target:'visualizer'
  const view=views[page]
  const focus=page==='focus'
  $('#notice').textContent=''
  if(page==='run'&&!mine){navigate('/import/',true);$('#notice').textContent='Choose a local file to view this run.';return}
  if(page==='import')$('#error').textContent=''
  if(page==='examples'){
    const query=new URLSearchParams(location.search).get('run')
    if(query&&/^(resnet|vit)-(flower|china)-(pgd|random)$/.test(query)){
      query.split('-').forEach((v,i)=>$('#'+['arch','scene','attack'][i]).value=v)
    }else if(!query){
      $('#arch').value='vit';$('#scene').value='china';$('#attack').value='pgd'
    }
    if(record?.key!==exampleKey())await loadExample()
    if(sequence!==navigation)return
    lastExample='/examples/?run='+exampleKey()
    $('#examplesTab').href=lastExample
    lastRun=lastExample
  }else if(page==='run'){
    if(mine!==record)setMode(mine)
    lastRun='/run/'
  }else if(page==='visualizer'||page==='samples'||view==='neurons'){
    if(record)setMode(null)
    lastRun='/'
    if(page==='samples')gallery(-1)
  }
  $('#openTrace').hidden=$('#nOpen').hidden=!!record||focus
  $('#experiment').hidden=$('#layerStory').hidden=page!=='visualizer'
  $('#work').classList.toggle('liveExperiment',page==='visualizer')
  if(view==='work'){
    const title=focus?'Focus <em>view</em>':record?(record===mine?'Imported <em>run</em>':'Precomputed <em>examples</em>'):''
    if(title)$('#workTitle').innerHTML=title
    if(record)$('#intro').textContent=(record===mine?'Inspect the distances and previews from your local file.':'Compare PGD and random noise on two photographs using ResNet-50 or ViT-B/16.')
    if(page==='visualizer'){
      showExperiment()
      draw()
    }
    $('#exitFocus').hidden=!focus
    $('#export').hidden=$('#expand').hidden=focus
  }
  $('#proof').replaceChildren()
  if(page==='export'){
    $('#saved').textContent=''
    $('#exportSubtitle').textContent=(record?record.model+' · '+record.method:'Digits CNN · Sample '+id(sample)+' · '+$('#kind').selectedOptions[0].text+' · ε = '+eps)+' · '+(inf?'ℓ∞':'ℓ₂')+' distance'
    const img=new Image()
    img.alt='Preview of the exported network diagram and deviation plot'
    img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(figure())
    $('#proof').append(img)
  }
  all('.page').forEach(n=>n.hidden=n.id!==view)
  document.body.classList.toggle('focus',focus)
  if(page==='compare'&&typeof ComparePage!=='undefined')ComparePage.enter()
  else if(typeof ComparePage!=='undefined')ComparePage.updateReturnBanner(page)
  if(view==='neurons')Neurons.enter(page==='trace')
  if(page==='samples'){
    const from=new URLSearchParams(location.search).get('from')
    const back=$('#picker .back')
    back.href=from==='trace'?'/trace/':from==='neurons'?'/neurons/':'/'
    back.textContent=from==='trace'?'Output trace':from==='neurons'?'Neuron explorer':'Layers'
  }
  syncPan()
  document.title=titles[page]+' · LayerScope'
  const active=focus||page==='export'?(record?record===mine?'run':'examples':'visualizer'):page==='samples'?(location.search==='?from=trace'?'trace':location.search==='?from=neurons'?'neurons':'visualizer'):page==='guide'?'docs':page
  all('nav [data-route]').forEach(a=>{
    if((a.pathname.split('/')[1]||'visualizer')===active)a.setAttribute('aria-current','page')
    else a.removeAttribute('aria-current')
  })
  all('[data-back]').forEach(a=>{a.href=lastRun})
  $('#mineTab').hidden=!mine
  $('main').focus({preventScroll:true})
  const anchor=document.getElementById(location.hash.slice(1))
  if(anchor&&!anchor.closest('[hidden]'))anchor.scrollIntoView()
  else window.scrollTo(0,0)
}
for(const article of all('article')){
  const toc=article.querySelector('.contents')
  const routeBase=article.id==='guide'?'docs':article.id
  article.querySelectorAll('h2').forEach(section=>{
    let a=document.createElement('a')
    a.href='/'+routeBase+'/#'+section.id
    a.textContent=section.textContent
    a.dataset.route=''
    toc.append(a)
  })
}
document.addEventListener('click',e=>{
  const a=e.target.closest('a[data-route],a[data-back]')
  if(!a||e.defaultPrevented||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return
  e.preventDefault()
  navigate(a.href)
})
window.addEventListener('popstate',renderPage)
$('#svg').onclick=()=>download('svg',figure(),'image/svg+xml')
function syncPan(){
  const pan=$('.pan')
  const overflow=pan.clientWidth&&pan.scrollWidth>pan.clientWidth+2
  $('#smallNav').hidden=!overflow
  if(!overflow)return
  const labels=record?record.predictions?.map(p=>p.label):[a.label,b.label]
  $('#predSummary').textContent=labels?labels.map(label=>shorten(String(label),12)).join(' → '):'Swipe to explore'
  const n=ds.length
  $('#depth').max=n+1
  $('#depth').value=sel+1
  $('#layerCounter').textContent='Layer '+(sel+1)+' of '+n
}
function panTo(k){
  if(k===0||k===ds.length+1){
    $('.pan').scrollLeft=k?$('.pan').scrollWidth:0
    $('#depth').value=k
    $('#layerCounter').textContent=k?'Output':'Input'
  }else{pick(k-1);centerLayer()}
}
$('#depth').oninput=e=>panTo(+e.target.value)
$('#startPan').onclick=()=>panTo(0)
$('#endPan').onclick=()=>panTo(ds.length+1)
window.addEventListener('resize',syncPan)
initRecords()
update()
if(['#examples','#guide'].includes(location.hash)&&location.pathname==='/')history.replaceState({},'','/'+location.hash.slice(1)+'/')
renderPage()
