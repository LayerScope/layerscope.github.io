// Channels-last, flattened feature tensors. Reverse steps compute the input gradient.
const vec=n=>new Float64Array(n), argmax=a=>a.indexOf(Math.max(...a))
const params=model.params.map(w=>new Float64Array(w))
function forward(x) {
  let acts=[],pre=[],back=[],v=Float64Array.from(x)
  function affine(k,h,c,m){
    const f=v,w=params[k*2],bias=params[2*k+1],n=h*h,o=vec(n*m),conv=h>1
    for(let i=0;i<n;i++){
      const y=Math.floor(i/h),l=i%h
      o.set(bias,i*m)
      for(let t=0;t<(conv?9:1);t++){
        const a=conv?y+Math.floor(t/3)-1:0,b=conv?l+t%3-1:0
        if(a<0||a>=h||b<0||b>=h)continue
        for(let z=0;z<c;z++){
          const p=f[(a*h+b)*c+z],offset=(t*c+z)*m
          if(p) for(let j=0;j<m;j++)o[i*m+j]+=w[offset+j]*p
        }
      }
    }
    pre.push(k<4?o.slice():o)
    if(k<4)for(let j=0;j<o.length;j++)o[j]=Math.max(o[j],0)
    back.push(g=>{
      if(k<4)for(let j=0;j<o.length;j++)if(o[j]<=0)g[j]=0
      const d=vec(f.length)
      for(let i=0;i<n;i++){
        const y=Math.floor(i/h),l=i%h
        for(let t=0;t<(conv?9:1);t++){
          const a=conv?y+Math.floor(t/3)-1:0,b=conv?l+t%3-1:0
          if(a<0||a>=h||b<0||b>=h)continue
          for(let z=0;z<c;z++){
            let sum=0,offset=(t*c+z)*m
            for(let j=0;j<m;j++)sum+=w[offset+j]*g[i*m+j]
            d[(a*h+b)*c+z]+=sum
          }
        }
      }
      return d
    })
    acts.push(o);v=o
  }
  affine(0,8,1,8);affine(1,8,8,12)
  let pooled=vec(192),indices=[]
  for(let i=0;i<192;i++){
    const z=Math.floor(i/48)*192+Math.floor(i%48/12)*24+i%12
    let ids=[z,z+12,z+96,z+108]
    pooled[i]=Math.max(...ids.map(j=>v[j]))
    indices.push(ids.filter(j=>v[j]===pooled[i]))
  }
  back.push(g=>{let r=vec(768);indices.forEach((ids,i)=>ids.forEach(j=>r[j]+=g[i]/ids.length));return r})
  pre.push(null);acts.push(pooled);v=pooled
  affine(2,4,12,16);affine(3,1,256,64);affine(4,1,64,10)
  const max=Math.max(...v),prob=v.map(q=>Math.exp(q-max)),s=prob.reduce((a,b)=>a+b)
  for(let i=0;i<10;i++)prob[i]/=s
  return {acts,pre,prob,label:argmax(prob),grad(y){const g=prob.slice();g[y]--;return back.reduceRight((d,f)=>f(d),g)}}
}
function perturb(sample,eps,kind) {
  const {x,y,id}=sample
  let u=Float64Array.from(x),seed=id+1678
  function sign(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed<2147483648?-1:1}
  if(!eps)return u
  const it=kind==='pgd'?12:1,step=it===1?eps:eps/4
  for(let j=0;j<it;j++){
    const g=kind==='random'?null:forward(u).grad(y)
    u=u.map((q,i)=>Math.max(0,x[i]-eps,Math.min(1,x[i]+eps,q+step*(g?Math.sign(g[i]):sign()))))
  }
  return u
}
function compare(a,b,inf){
  return a.acts.map((v,i)=>{
    let peak=0,sq=0,idx=0
    const delta=v.map((z,j)=>Math.abs(z-b.acts[i][j]))
    delta.forEach((x,j)=>{if(x>peak){peak=x;idx=j}sq+=x*x})
    return {delta,peak,idx,l2:Math.sqrt(sq),d:inf?peak:Math.sqrt(sq)}
  })
}
