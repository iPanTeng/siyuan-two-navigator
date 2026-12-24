const {escapeNavMessage}=require('./folder-ui')
const {navigatorIcon,nativeEmojiOptions}=require('./native-display')
const {matchesPlacement}=require('./document-tree')
const {treeIconColors,setIconColors,locationSource,nativeSource}=require('./notebook-color')
// Native icons are managed by SiYuan. Only explicit look choices go into the files.
function colorPatch(original,draft){
  const patch={}
  if((draft.color||'')!==(original.color||''))patch.color=draft.color||''
  if(washColor(draft)!==washColor(original)){
    patch.background=draft.background||''
    patch.backgroundOpacity=opacityOf(draft)
  }
  return patch
}
function lookHex(s){
  return typeof s==='string'&&/^#[a-f0-9]{6}$/i.test(s)?s:''
}
function opacityOf(style){
  const n=style?.backgroundOpacity
  return style?.background&&Number.isInteger(n)&&n>=0&&n<=100?n:100
}
function washColor(style){
  const color=lookHex(style?.background),alpha=opacityOf(style)
  return !color||alpha===100?color:color+Math.round(alpha*255/100).toString(16).padStart(2,'0')
}
function hexToHSV(hex){
  const [r,g,b]=hex.slice(1).match(/../g).map(n=>parseInt(n,16)/255)
  const v=Math.max(r,g,b),d=v-Math.min(r,g,b)
  const h=!d?0:v===r?(g-b)/d:v===g?2+(b-r)/d:4+(r-g)/d
  return [(h*60+360)%360,v?d/v:0,v]
}
function hsvToHex(h,s,v){
  const channel=n=>{
    const k=(n+h/60)%6
    const value=v*(1-s*Math.max(0,Math.min(k,4-k,1)))
    return Math.round(value*255).toString(16).padStart(2,'0')
  }
  return '#'+[5,3,1].map(channel).join('')
}
// Re-read the specific target, including after a lost response. A retry can
// finish a failed local save without submitting a confirmed native icon again.
async function saveAppearance({row,scope,original,draft,request,allowed,saveLocal,confirmedIcon,layout}){
  const book=row.kind==='book'
  if(draft.background&&draft.backgroundOpacity!==undefined&&draft.backgroundOpacity!==opacityOf(draft))throw Error('背景透明度无效')
  const local=draft.color!==original.color||washColor(draft)!==washColor(original)
  const iconChanged=draft.icon!==(row.icon||'')
  function check(){
    if(!allowed())throw Error('当前只读或外观面板已关闭')
  }
  check()
  if(!row.id||!row.book||!row.path||!['book','folder','note'].includes(row.kind)||
    book!==(row.id===row.book)||book!==(row.path==='/'))throw Error('目标身份不符')
  if(local&&!scope)throw Error('缺少工作空间标识')
  if([draft.color,draft.background].some(v=>v!==lookHex(v)))throw Error('颜色格式无效')
  async function current(){
    check()
    if(book){
      const books=await request('/api/notebook/lsNotebooks',{})
      const info=books?.notebooks?.find(b=>!b.closed&&b.id===row.id)
      if(!info||info.name!==row.title)throw Error('笔记本已变化')
      return info.icon||''
    }
    const place=await request('/api/filetree/getPathByID',{id:row.id})
    if(place?.notebook!==row.book||place.path!==row.path)throw Error('文档已移动')
    check()
    const attrs=await request('/api/attr/getBlockAttrs',{id:row.id})
    if(!attrs||typeof attrs!=='object'||Array.isArray(attrs)||attrs.id!==undefined&&attrs.id!==row.id||
      attrs.title&&attrs.title!==row.title||
      attrs['custom-hidden']==='true'||(layout?layout.kindFor(row.id,row.path)!==row.kind:!matchesPlacement(row,attrs)))throw Error('文档已变化')
    return attrs.icon||''
  }
  const icon=await current()
  check()
  if(iconChanged&&icon!==draft.icon){
    if(icon!==(row.icon||''))throw Error('图标已变化，请刷新重试')
    try{
      if(book)await request('/api/notebook/setNotebookIcon',{notebook:row.id,icon:draft.icon})
      else await request('/api/attr/setBlockAttrs',{id:row.id,attrs:{icon:draft.icon}})
    }catch{/* The server may have committed before the response was lost. */}
    let confirmed=false
    try{confirmed=await current()===draft.icon}catch{}
    if(!confirmed)throw Error('图标结果未确认，请刷新核对。未提交本机颜色和背景。')
  }
  if(iconChanged)confirmedIcon?.(draft.icon)
  if(local){
    try{
      check()
      const data={color:draft.color,background:draft.background}
      if(opacityOf(draft)!==100)data.backgroundOpacity=draft.backgroundOpacity
      await saveLocal(data)
    }catch(error){
      throw Error((iconChanged?'图标已确认。':'')+'本机颜色和背景未确认。'+error.message)
    }
  }
}
// Native rows are flat and virtualized. Resolve from the full occurrence
// key, not sibling order or rendered indentation. Never retain row references.
// One pair of theme rules, independent of the number of saved colors.
const iconRules=['light','dark'].map(theme=>{
  const mode=theme==='dark'?'[data-theme-mode="dark"]':':not([data-theme-mode="dark"])'
  return 'html[data-twosak-tree]'+mode+' :is(.two-nav-panel.live .level[data-nav-source],.file-tree__items li.file-tree__row[data-two-nav-source]){--two-nav-tree-icon-color:var(--two-nav-icon-'+theme+')}'
}).join('\n')
function nativeTreeColors(doc,hasBackground,iconColors){
  const root=doc.documentElement,Observer=doc.defaultView?.MutationObserver
  if(!root||!Observer)return {refresh(){},dispose(){}}
  const row='li.file-tree__row[data-tree-key]',scope='.file-tree__items '+row
  const attr='data-two-nav-source',marked='li['+attr+']'
  let watching=false,disposed=false
  function paint(node){
    const source=node.isConnected&&node.matches(scope)
      ?nativeSource(node.getAttribute('data-tree-key'),hasBackground):''
    const previous=node.getAttribute(attr)
    if(!source&&!previous)return
    if(!source)node.removeAttribute(attr)
    else if(previous!==source)node.setAttribute(attr,source)
    setIconColors(node,source&&iconColors(source))
  }
  function collect(node,batch){
    if(node.nodeType!==1)return
    if(node.matches(row)||node.matches(marked))batch.add(node)
    else if(node.childElementCount){
      for(const child of node.querySelectorAll(row+','+marked))batch.add(child)
    }
  }
  const rows=new Observer(records=>{
    if(!watching||disposed)return
    const batch=new Set()
    for(const record of records){
      if(record.type==='attributes'){
        if(record.target.matches(row)||record.target.matches(marked))batch.add(record.target)
      }else{
        // Typing, previewing and drawing the dock cannot create native tree rows.
        if(record.target.closest?.('.protyle,.two-nav-panel,.two-nav-look'))continue
        for(const node of record.addedNodes)collect(node,batch)
        for(const node of record.removedNodes)collect(node,batch)
      }
    }
    for(const node of batch)paint(node)
  })
  function clear(){
    rows.disconnect()
    watching=false
    for(const node of doc.querySelectorAll(marked)){
      node.removeAttribute(attr)
      setIconColors(node,null)
    }
  }
  function refresh(){
    if(disposed)return
    if(!root.hasAttribute('data-twosak-tree')){
      if(watching)clear()
      return
    }
    if(!watching){
      rows.observe(doc.body,{subtree:true,childList:true,attributes:true,attributeFilter:['data-tree-key']})
      watching=true
    }
    for(const node of doc.querySelectorAll(scope+','+marked))paint(node)
  }
  const toggle=new Observer(refresh)
  toggle.observe(root,{attributes:true,attributeFilter:['data-twosak-tree']})
  return {refresh,dispose(){disposed=true;toggle.disconnect();clear()}}
}
function appearanceStore(scope,plugin,canWrite,refresh,request){
  const {Dialog,openEmoji,openColorPicker,showMessage}=require('siyuan')
  const db=plugin.store
  const group=row=>row.kind==='book'?'notebook-colors':'document-colors'
  const style=row=>{
    const data=db.get(group(row))[row.id]
    return {color:lookHex(data?.color),background:lookHex(data?.background),backgroundOpacity:opacityOf(data)}
  }
  // The native tree can be visible even when the Navigator dock has never
  // opened. Index only this workspace's saved looks, never tree DOM nodes.
  let popup,session,disposed=false,sheet
  const colors=new Map()
  const hasBackground=entry=>colors.has(entry)
  let native
  function removeSheet(){
    native?.dispose()
    native=null
    sheet?.remove()
    sheet=null
  }
  // Resolve both themes on demand. A native or inherited row has no wash.
  function iconColors(source,entry){
    const item=colors.get(source)
    if(!item)return
    item.inks??=treeIconColors(source,item.wash)
    return source===entry?item.inks.painted:item.inks.plain
  }
  function updateColors(){
    if(disposed)return
    try{
      if(!colors.size)return removeSheet()
      if(!sheet){
        sheet=document.createElement('style')
        sheet.dataset.twoNavTreeIcons=''
        sheet.textContent=iconRules
        document.head.append(sheet)
      }
      native??=nativeTreeColors(document,hasBackground,iconColors)
      native.refresh()
    }catch{
      // Optional styling cannot turn a successful save into a failed write.
      removeSheet()
    }
  }
  function changed(g,value,external,was){
    if(disposed||!['notebook-colors','document-colors'].includes(g))return
    const looks=[],backgrounds=new Set(),kind=g==='notebook-colors'?'book/':'doc/'
    let inherited=false
    for(const id of new Set([...Object.keys(value),...Object.keys(was||{})])){
      const entry=kind+id,a=was?.[id],b=value[id]
      const wash=washColor(b)
      if(a?.color!==b?.color||washColor(a)!==wash)looks.push(entry)
      if((colors.get(entry)?.wash||'')===wash)continue
      if(colors.has(entry)!==!!wash)inherited=true
      if(wash)colors.set(entry,{wash})
      else colors.delete(entry)
      backgrounds.add(entry)
    }
    if(backgrounds.size)updateColors()
    if(looks.length)refresh({looks,backgrounds,inherited})
  }
  for(const [g,kind] of [['notebook-colors','book/'],['document-colors','doc/']]){
    for(const [id,data] of Object.entries(db.get(g))){
      const wash=washColor(data)
      if(wash)colors.set(kind+id,{wash})
    }
  }
  updateColors()
  db.listeners.add(changed)
  function open(row){
    if(disposed||popup)return
    if(!canWrite())return showMessage('当前只读或有其他操作正在进行')
    const origin=db.token(),base=db.get(group(row))
    const original=style(row),target={...row},draft={...original,icon:row.icon||''}
    let tab='icon',saving=false
    const box=popup=new Dialog({title:'外观设置',width:'min(610px,94vw)',
      content:'<div class="two-nav-look"><div class="preview"></div><nav></nav><section></section><footer></footer></div>',
      beforeClose:()=>disposed||!saving,destroyCallback(){
        if(popup!==box)return
        popup=null
        session?.destroy?.()
        session=null
      }})
    const area=box.element.querySelector('.two-nav-look')
    const preview=area.querySelector('.preview'),section=area.querySelector('section')
    const fields={icon:'图标',color:'颜色',background:'背景'}
    function btn(parent,name,fn){
      const b=document.createElement('button')
      b.type='button'
      b.className='b3-button b3-button--outline'
      b.textContent=name
      b.onclick=()=>{if(!disposed&&!saving&&popup===box)fn(b)}
      parent.append(b)
      return b
    }

    function recents(){
      const data=db.get('recent')
      const list=(name,valid)=>Array.isArray(data?.[name])?[...new Set(data[name].filter(valid))].slice(0,10):[]
      return {icons:list('icons',navigatorIcon),colors:list('colors',lookHex)}
    }
    async function rememberApplied(){
      if(!scope)return
      const changed=['color','background'].filter(k=>draft[k]&&draft[k]!==original[k]).map(k=>draft[k])
      const icons=draft.icon&&draft.icon!==row.icon?[draft.icon]:[]
      if(!changed.length&&!icons.length)return
      const prev=recents()
      try{
        await db.save('recent',{
          icons:[...new Set([...icons,...prev.icons])].slice(0,10),
          colors:[...new Set([...changed,...prev.colors])].slice(0,10)
        })
      }catch{showMessage('外观已保存，未能记录最近使用的颜色或图标。')}
    }
    function part(parent,tag,cls,text){
      const el=document.createElement(tag)
      if(cls)el.className=cls
      if(text!=null)el.textContent=text
      parent.append(el)
      return el
    }
    function paintIcon(el,value){
      el.replaceChildren()
      const icon=navigatorIcon(value)
      if(icon?.src){
        const img=part(el,'img')
        img.alt=''
        img.src=icon.src
        img.onerror=()=>{if(el.contains(img))paintIcon(el,'')}
      }else if(icon?.text)el.textContent=icon.text
      else{
        const id={note:'iconFile',folder:'iconFolder',book:'iconNewNoteBook'}[row.kind]
        el.innerHTML='<svg aria-hidden="true"><use href="#'+id+'"></use></svg>'
      }
    }
    function paint(){
      preview.style.color=draft.color
      preview.style.backgroundColor=washColor(draft)
      preview.replaceChildren()
      paintIcon(part(preview,'span','preview-icon'),draft.icon)
      preview.append(' '+row.title)
      for(const el of area.querySelectorAll('nav button')){
        const key=el.dataset.tab
        el.setAttribute('aria-pressed',String(key===tab))
        const sample=el.querySelector('.sample')
        if(key==='icon')paintIcon(sample,draft.icon)
        else sample.style.setProperty('--sample',key==='color'?draft.color: washColor(draft))
      }
    }
    function iconsPanel(){
      const source=nativeEmojiOptions(window.siyuan.emojis)
      const search=part(section,'input','b3-text-field search')
      search.placeholder='搜索思源图标'
      search.setAttribute('aria-label',search.placeholder)
      const results=part(section,'div','icons')
      function group(name,choices){
        part(results,'div','caption',name)
        const grid=part(results,'div','icon-grid')
        for(const item of choices){
          const b=btn(grid,'',()=>{draft.icon=item.value;paint();populate()})
          b.title=item.title||item.value
          b.setAttribute('aria-label',b.title)
          b.setAttribute('aria-pressed',String(item.value===draft.icon))
          paintIcon(b,item.value)
        }
      }
      function populate(){
        results.replaceChildren()
        const q=search.value.trim().toLowerCase()
        if(q){
          const matches=source.filter(x=>x.search.includes(q)).slice(0,100)
          if(matches.length)group('搜索结果',matches)
          else part(results,'p','caption','没有匹配项，可使用下方的更多图标。')
          return
        }
        const recent=recents().icons.map(value=>source.find(x=>x.value===value)||{value})
        if(recent.length)group('最近使用',recent)
        const ids=['1f4c1','1f4c2','1f4cb','1f4dd','1f4d6','1f4da','1f4cc','1f4ce','1f50d','1f4a1',
          '2b50','1f525','1f3af','1f4ca','1f4c5','1f680','2705','1f331','1f3e0','1f4bc']
        const common=ids.map(id=>source.find(x=>x.value===id)).filter(Boolean)
        group('常用图标',common.length?common:source.slice(0,20))
      }
      search.oninput=populate
      populate()
      btn(section,'更多图标…',b=>{
        if(typeof openEmoji!=='function')return showMessage('当前思源版本无法打开图标选择器')
        const {left:x,bottom:y}=b.getBoundingClientRect()
        openEmoji({position:{x,y},selectedCB:value=>{
          if(disposed||popup!==box||saving||!section.contains(b))return
          if(value&&!navigatorIcon(value))return showMessage('双栏暂不支持该图标')
          draft.icon=value||''
          paint();populate()
        }})
      })
    }
    function palette(field){
      const wrap=part(section,'div','palette')
      const left=part(wrap,'div'),right=part(wrap,'div','picker')
      const bg=field==='background'
      let [h,s,v]=hexToHSV(draft[field]||'#3b82f6')
      function swatches(label,values){
        if(!values.length)return
        part(left,'div','caption',label)
        const grid=part(left,'div','colors')
        for(const value of values){
          const b=btn(grid,'',()=>setHex(value))
          b.classList.add('swatch')
          b.style.backgroundColor=value
          b.title=value
          b.setAttribute('aria-label',value)
        }
      }
      swatches('预设颜色',['#ef4444','#f97316','#f59e0b','#eab308','#84cc16',
        '#22c55e','#10b981','#14b8a6','#06b6d4','#0ea5e9','#3b82f6','#6366f1','#8b5cf6','#a855f7','#d946ef',
        '#ec4899','#f43f5e','#6b7280','#64748b','#78716c'])
      swatches('最近使用',recents().colors)
      const head=part(right,'div','picker-head')
      part(head,'div','caption','拾色器')
      btn(head,'思源拾色器',async b=>{
        try{
          session?.destroy?.()
          const picker=session=openColorPicker({ownerPlugin:plugin,ownerElement:b,title:fields[field],value:draft[field]||'#3b82f6'})
          const result=await picker.result
          if(!disposed&&popup===box&&session===picker&&!saving&&section.contains(b)&&result?.type==='confirm'&&lookHex(result.value?.hex))setHex(result.value.hex)
        }catch{if(!disposed&&popup===box)showMessage('当前思源版本无法打开拾色器')}
      })
      const plane=part(right,'div','plane')
      plane.tabIndex=0
      plane.setAttribute('aria-label','饱和度和亮度，方向键微调')
      const dot=part(plane,'i')
      function range(label,max,cls,fn){
        const el=part(right,'input',cls)
        el.type='range';el.min='0';el.max=String(max)
        el.setAttribute('aria-label',label)
        el.oninput=()=>{if(!saving)fn(Number(el.value))}
        return el
      }
      const hue=range('色相',359,'hue',n=>{h=n;update()})
      const alpha=bg&&range('背景不透明度',100,'alpha',n=>{draft.backgroundOpacity=n;update()})
      const controls=part(right,'label','hex','HEX')
      const hex=part(controls,'input','b3-text-field')
      hex.maxLength=7;hex.spellcheck=false
      const percent=bg&&part(controls,'output')
      function update(commit=true,typing=false){
        const color=hsvToHex(h,s,v)
        if(commit)draft[field]=color
        if(!typing)hex.value=color
        hex.setCustomValidity('')
        hue.value=String(Math.round(h))
        plane.style.backgroundColor='hsl('+h+' 100% 50%)'
        dot.style.left=s*100+'%'
        dot.style.top=(1-v)*100+'%'
        if(bg){
          alpha.style.setProperty('--sample',color)
          alpha.value=String(opacityOf(draft))
          percent.textContent=alpha.value+'%'
        }
        for(const b of left.querySelectorAll('.swatch'))b.setAttribute('aria-pressed',String(b.title===draft[field]?.toLowerCase()))
        paint()
      }
      function setHex(value,typing=false){
        ;[h,s,v]=hexToHSV(value)
        update(true,typing)
      }
      hex.oninput=()=>{
        if(saving)return
        const value=hex.value.startsWith('#')?hex.value:'#'+hex.value
        if(lookHex(value))setHex(value,true)
        else hex.setCustomValidity('请输入六位十六进制颜色')
      }
      function pick(e){
        if(saving)return
        const rect=plane.getBoundingClientRect(),clip=n=>Math.max(0,Math.min(1,n))
        s=clip((e.clientX-rect.left)/rect.width)
        v=1-clip((e.clientY-rect.top)/rect.height)
        update()
      }
      plane.onpointerdown=e=>{if(e.button===0){plane.setPointerCapture(e.pointerId);pick(e)}}
      plane.onpointermove=e=>{if(plane.hasPointerCapture(e.pointerId))pick(e)}
      plane.onkeydown=e=>{
        if(saving||!['ArrowDown','ArrowUp','ArrowLeft','ArrowRight'].includes(e.key))return
        e.preventDefault()
        const clip=n=>Math.max(0,Math.min(1,n))
        s=clip(s+(e.key==='ArrowRight'?0.01:e.key==='ArrowLeft'?-0.01:0))
        v=clip(v+(e.key==='ArrowUp'?0.01:e.key==='ArrowDown'?-0.01:0))
        update()
      }
      update(false)
    }
    function draw(){
      session?.destroy?.()
      session=null
      section.replaceChildren()
      if(tab==='icon')iconsPanel()
      else palette(tab)
      remove.textContent='移除'+fields[tab]
      paint()
    }
    for(const [field,name] of Object.entries(fields)){
      const b=btn(area.querySelector('nav'),name,()=>{tab=field;draw()})
      b.dataset.tab=field
      const sample=document.createElement('span')
      sample.className='sample'
      b.prepend(sample)
    }
    const footer=area.querySelector('footer')
    const remove=btn(footer,'',()=>{draft[tab]='';if(tab==='background')draft.backgroundOpacity=100;draw()})
    btn(footer,'恢复默认',()=>{draft.icon=draft.color=draft.background='';draft.backgroundOpacity=100;draw()})
    btn(footer,'取消',()=>box.destroy())
    btn(footer,'应用',async()=>{
      if(!canWrite(origin))return showMessage('当前不可写，请关闭后重试')
      if(section.querySelector('input:invalid'))return section.querySelector('input:invalid').reportValidity()
      saving=true
      let iconSaved=false
      const allowed=()=>!disposed&&popup===box&&canWrite(origin)
      try{
        await saveAppearance({row:target,layout:plugin.placements,scope,original,draft:{...draft},request,allowed,
          confirmedIcon:value=>{target.icon=value;iconSaved=true},
          saveLocal(data){
            const patch=colorPatch(original,data)
            return db.save(group(row),{[row.id]:patch},base)
          }
        })
        saving=false
        if(!disposed&&popup===box){rememberApplied();box.destroy()}
      }catch(err){
        if(!disposed&&popup===box)showMessage(escapeNavMessage(row.label+' · '+row.id+' · '+err.message),5000,'error')
      }finally{
        saving=false
        if(!disposed&&iconSaved)refresh()
      }
    }).classList.add('chosen')
    draw()
  }
  return {
    bindWorkspace(next){
      if(disposed||scope||!next)return
      scope=next
    },
    iconColors,iconSource:location=>colors.size?locationSource(location,hasBackground):'',
    open,style(row){const data=style(row);return {color:data.color,background:washColor(data)}},
    occupied:()=>!!popup,
    dispose(){
      disposed=true
      db.listeners.delete(changed)
      removeSheet()
      colors.clear()
      popup?.destroy()
      popup=null

    }
  }
}
module.exports={colorPatch,appearanceStore,saveAppearance,washColor,hexToHSV,hsvToHex}
