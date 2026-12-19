// Native icons are values, not markup. Only load local emoji resources and
// SiYuan's dynamic icon endpoint. Never fetch an arbitrary URL from note data.
function navigatorIcon(value){
  if(typeof value!=='string'||!value||value.length>4096)return null
  if(/^[0-9a-f]{1,6}(-[0-9a-f]{1,6}){0,31}$/i.test(value)){
    const points=value.split('-').map(v=>parseInt(v,16))
    if(points.some(n=>n<32||n>0x10ffff||n>=0xd800&&n<=0xdfff))return null
    return {text:String.fromCodePoint(...points)}
  }
  if(value.startsWith('api/icon/getDynamicIcon?')){
    const params=new URLSearchParams(value.slice(value.indexOf('?')+1).replaceAll('&amp;','&'))
    if(!params.has('type'))return null
    return {src:'/api/icon/getDynamicIcon?'+params.toString()}
  }
  if(!/\.(?:svg|png|gif|jpe?g|webp|avif)$/i.test(value))return null
  try{
    const segments=value.split('/').map(decodeURIComponent)
    if(segments.some(s=>!s||s==='.'||s==='..'||/[\\/:?#%\x00-\x1f]/.test(s)))return null
    return {src:'/emojis/'+segments.map(encodeURIComponent).join('/')}
  }catch{return null}
}

// The host chooses icons by the real file tree, not the projected pane.
function iconSettings(host){
  const defaults=host?.storage?.['local-images']
  const value=name=>typeof defaults?.[name]==='string'?defaults[name]:''
  return JSON.stringify([host?.config?.fileTree?.useSVGDefaultIcon===true,value('note'),value('folder'),value('file')])
}
function treeIcon(row,host){
  const type=row.kind==='book'?'note':row.hasSubDocs?'folder':'file'
  const symbol=({note:'iconNotebook',folder:'iconFileText',file:'iconFile'})[type]
  const defaults=host?.storage?.['local-images']
  const value=navigatorIcon(row.icon)||
    (host?.config?.fileTree?.useSVGDefaultIcon!==true&&navigatorIcon(defaults?.[type]))
  return {symbol,...value}
}

// Pinned links are alternate ways to reach existing, available rows.
// Never treat a notebook's root document as a notebook action.
function visiblePins(pins,find){
  const result=[],seen=new Set()
  for(const pin of pins){
    const row=find(pin.id)
    if(!row||seen.has(row.id))continue
    if(row.kind==='book'){
      if(pin.rootDoc&&row.id===pin.notebook){
        seen.add(row.id)
        result.push({...pin,kind:'rootDoc'})
      }
      continue
    }
    if(pin.rootDoc||row.id===pin.notebook)continue
    let parent=row
    const chain=new Set()
    while(parent&&parent.kind!=='book'){
      if(chain.has(parent.id)){parent=null;break}
      chain.add(parent.id)
      parent=find(parent.parentId)
    }
    if(parent?.id!==pin.notebook)continue
    seen.add(row.id)
    result.push(row)
  }
  return result
}
function nativeEmojiOptions(groups){
  const result=[],seen=new Set()
  for(const group of Array.isArray(groups)?groups:[]){
    for(const entry of Array.isArray(group?.items)?group.items:[]){
      const value=entry?.unicode
      if(seen.has(value)||!navigatorIcon(value))continue
      seen.add(value)
      const title=entry.description_zh_cn||entry.description||value
      const search=[title,entry.description,entry.keywords,entry.keywords_zh_cn,value].join(' ').toLowerCase()
      result.push({value,title,search})
    }
  }
  return result
}
// A pending lazy image still occupies its grid cell, so the browser can
// load it after a mask disappears. Switch both layers with one attribute.
function watchImageReadiness(root){
  const selector='.sy-image > img'
  const pending=new WeakMap()
  let disposed=false
  function reset(img){
    pending.delete(img)
    delete img.dataset.navReady
  }
  async function ready(img){
    if(disposed||!root.contains(img)||!img.matches?.(selector))return
    if(!img.complete||!img.naturalWidth||!img.naturalHeight)return
    const ticket={src:img.src,current:img.currentSrc}
    pending.set(img,ticket)
    try{await img.decode()}catch{return}
    if(disposed||pending.get(img)!==ticket||!root.contains(img)||!img.matches(selector))return
    if(img.src===ticket.src&&img.currentSrc===ticket.current&&img.complete&&img.naturalWidth&&img.naturalHeight)
      img.dataset.navReady='true'
  }
  function loaded(event){ready(event.target)}
  function failed(event){
    if(event.target.matches?.(selector))reset(event.target)
  }
  const changes=new root.ownerDocument.defaultView.MutationObserver(records=>{
    for(const img of new Set(records.map(record=>record.target))){
      if(!img.matches(selector))continue
      reset(img)
      ready(img)
    }
  })
  changes.observe(root,{subtree:true,attributes:true,attributeFilter:['src','srcset']})
  root.addEventListener('load',loaded,true)
  root.addEventListener('error',failed,true)
  for(const img of root.querySelectorAll(selector))ready(img)
  return ()=>{
    disposed=true
    changes.disconnect()
    root.removeEventListener('load',loaded,true)
    root.removeEventListener('error',failed,true)
  }
}
module.exports={watchImageReadiness,iconSettings,treeIcon,navigatorIcon,visiblePins,nativeEmojiOptions}
