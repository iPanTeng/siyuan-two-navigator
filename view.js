const {planHierarchy}=require('./hierarchy')
const {keySelection}=require('./hotkeys')
const {bindRowDrag}=require('./drag')
const {navigatorSorts,layoutFor,createPreferences,sortOptions}=require('./preferences')
const {moveIndex}=require('./moves')
const {treeIcon,visiblePins,watchImageReadiness}=require('./native-display')
const {treeEntry,toolboxGlyph,applyIconInk}=require('./notebook-color')
const {project,expandBranch,locationFor,partitionNotes,markedTitle}=require('./tree')
const {bindShortcutDrag}=require('./shortcuts')
const {describeTarget}=require('./folders')
const {documentLocation}=require('./document-tree')
function bindTitleInput(input,onQuery){
  let composing=false,last=input.value
  function commit(){
    if(composing||input.value===last)return
    last=input.value
    onQuery(last)
  }
  const events={
    compositionstart(){composing=true},
    compositionend(){composing=false;commit()},
    input(event){if(!event.isComposing)commit()}
  }
  for(const [type,fn] of Object.entries(events))input.addEventListener(type,fn)
  function dispose(){
    for(const [type,fn] of Object.entries(events))input.removeEventListener(type,fn)
  }
  dispose.reset=()=>{composing=false;last=input.value}
  dispose.composing=()=>composing
  return dispose
}
function extendSelection(selected,ids,id,anchor,range,single){
  if(!ids.includes(id))return null
  if(!ids.includes(anchor))selected.clear()
  if(range&&ids.includes(anchor)){
    const start=ids.indexOf(anchor),end=ids.indexOf(id)
    for(const k of ids.slice(Math.min(start,end),Math.max(start,end)+1))selected.add(k)
    return anchor
  }
  // Only a deliberate, still visible click counts. Never inherit the editor's active ID.
  if(single&&!selected.size&&anchor!==id&&ids.includes(anchor))selected.add(anchor)
  if(selected.has(id))selected.delete(id)
  else selected.add(id)
  return id
}
function browseSelection(mode,next){
  return {mode:['normal','folder'].includes(next)?next:mode,marking:next==='mark'}
}
// Persist the hidden side, as in layout-v2. Only an explicit dual action restores both.
function nextHidden(hidden,action){
  switch(action){
    case 'hideList':return 'right'
    case 'hideTree':return 'left'
    case 'enterList':return hidden?'left':''
    case 'back':return hidden?'right':''
    case 'dual':return ''
    default:return hidden
  }
}
function shownPage(hidden,side){return hidden!==side}
// layoutFor normalizes an absent offset to zero. Check the stored fields
// so an explicit zero counts, but a default or another folder does not.
function hasSavedScroll({options,layout},dir,hidden){
  if(!options.rememberScroll)return false
  const valid=n=>Number.isFinite(n)&&n>=0
  return (shownPage(hidden,'left')&&valid(layout?.left))||
    (shownPage(hidden,'right')&&!!dir&&Array.isArray(layout?.positions)&&
      layout.positions.some(row=>Array.isArray(row)&&row[0]===dir&&valid(row[1])))
}
function beginTitle(selected,id){
  selected.clear()
  return id
}
function pageTail(last,event){
  if(!last||!event.detail&&event.type!=='pointerdown')return false
  const elapsed=event.timeStamp-last.timeStamp
  return elapsed>=0&&elapsed<=300&&Math.hypot(event.clientX-last.clientX,event.clientY-last.clientY)<=6
}
function titleAction({kind,children,notes=false,folders=false,mode,browse,single,keyboard}){
  if(kind==='book')return 'browse'
  if(kind==='folder'){
    if(browse==='folder')return !single&&children?'toggleFolder':'browse'
    // In one pane the title always enters the list; the arrow owns the branch.
    if(!keyboard&&(children||notes)){
      if(mode===2)return 'delay'
      if(mode===1)return single||!children?'browse':'toggleFolder'
    }
  }
  if(keyboard||browse==='folder')return 'open'
  if(!children&&folders)return mode===1?'folders':mode===2?'delay':'open'
  if(!children)return 'open'
  return mode===1?'toggle':mode===2?'delay':'open'
}
// Native mode 2 waits for a second click on the same document. No DOM events
// are replayed, and the old row must still be valid when the timer expires.
function clickDelay(schedule=setTimeout,unschedule=clearTimeout){
  let pending
  function cancel(){
    if(pending)unschedule(pending.timer)
    pending=null
  }
  function press(id,valid,apply){
    const twice=pending?.id===id&&pending.valid()
    cancel()
    if(twice){if(valid())apply(true);return}
    const item={id,valid}
    pending=item
    item.timer=schedule(()=>{
      if(pending!==item)return
      pending=null
      if(valid())apply(false)
    },300)
  }
  return {press,cancel}
}
function pageForTarget(hidden,kind,source,ownFolder){
  if(!hidden)return ''
  if(kind==='note'||source==='shortcut')return nextHidden(hidden,'enterList')
  // Opening a folder's own document may be echoed by the editor after the
  // folder has already led us to its list. Do not bounce back to the tree.
  if(source==='auto'&&ownFolder)return hidden
  return nextHidden(hidden,'back')
}
function change(s,action,id,browseMode='normal'){
  if(action==='toggle') s.expanded.has(id)?s.expanded.delete(id):s.expanded.add(id)
  if(action==='dir'){s.dir=id;if(browseMode!=='folder')s.open=id}
  if(action==='note') s.open=id
  if(action==='hide') s.hidden=nextHidden(s.hidden,s.hidden===id?'dual':id==='left'?'hideTree':'hideList')
}
function clampWidth(w,total){
  const min=Math.min(210,total*.4)
  return Math.max(min,Math.min(w,total-Math.min(240,total*.47)))
}
function showReaderOnly(live,full){
  return !live&&full===true
}
function commonBook(ids,find){
  const books=new Set()
  for(const id of ids){
    let row=find(id)
    while(row&&row.kind!=='book')row=find(row.parentId)
    books.add(row?.id)
    if(books.size>1)return undefined
  }
  return books.values().next().value
}
// Keep a longest increasing subsequence of the old row positions in place.
// A single drag across a long list then moves just the dragged row, not every
// row that it passed. Expanded subtrees can span several adjacent rows.
function stationaryRows(positions){
  const tails=[],previous=[]
  for(let i=0;i<positions.length;i++){
    let lo=0,hi=tails.length
    while(lo<hi){
      const mid=(lo+hi)>>>1
      if(positions[tails[mid]]<positions[i])lo=mid+1
      else hi=mid
    }
    previous[i]=tails[lo-1]
    tails[lo]=i
  }
  const keep=new Set()
  for(let i=tails.at(-1);i!==undefined;i=previous[i])keep.add(i)
  return keep
}
function trimSelection(selected,anchor,visible){
  for(const id of selected)if(!visible(id))selected.delete(id)
  return anchor&&visible(anchor)?anchor:null
}
function isMarkClick(event,title,hit){
  return !!title?.contains(hit)&&event.detail===1&&event.button===0&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey
}
function canDrop(plan,pins,fixed,visible){
  const ids=plan.ids?[...plan.ids,...(plan.intent?.type==='drop'?[plan.intent.targetId]:[])]:[plan.id,plan.action.targetId]
  return ids.every(visible)&&(plan.kind!=='note'||Array.isArray(pins)&&
    [...ids,...(plan.steps||[]).map(step=>step.targetId)].every(id=>!fixed.has(id)))
}
// The footer and empty space must never expose destructive actions for an implied target.
function navigationMenus(actions,find,selected,currentDir,clearSelection,visible=()=>true,revision=()=>0){
  function menu(id,x,y,native=false){
    const ids=selected.has(id)?[...selected]:[id]
    const target=find(id)
    if(!target||!actions.commands)return
    if((native||selected.has(id))&&ids.some(k=>!find(k)||!visible(k))){
      clearSelection()
      actions.notify?.('选中的条目已变化，请重新选择。')
      return
    }
    const kind=ids.every(k=>find(k)?.kind===target.kind)?target.kind:null
    if(native&&!selected.has(id))clearSelection()
    const explicit=selected.has(id),generation=revision(),dir=currentDir()
    const current=()=>generation===revision()&&currentDir()===dir&&
      ids.every(k=>find(k)&&(!native&&!explicit?dir===k:visible(k)))&&
      (explicit?selected.size===ids.length&&ids.every(k=>selected.has(k)):!selected.size)
    if(native&&actions.treeMenu){
      actions.treeMenu(ids,find,x,y,kind,false,current)
      return
    }
    const expected=ids.map(id=>{
      const r=describeTarget(id,find)
      return {id,notebookId:r.book,path:r.path,title:r.title,placement:r.placement,depthLimit:r.depthLimit}
    })
    const items=actions.commands(ids,commonBook(ids,find),kind,{expected})
    actions.menu(items.map(item=>typeof item?.click!=='function'?item:{...item,click:()=>{
      if(current())return item.click()
      actions.notify?.('菜单目标已变化，请重新选择。')
    }}),x,y)
  }
  function context(e){
    if(!actions.commands||e.target.closest('input,select'))return
    if(e.target.closest('.shortcut-box')){e.preventDefault();e.stopPropagation();return}
    const pin=e.target.closest('.pin-link')
    if(pin){
      e.preventDefault()
      e.stopPropagation()
      const id=pin.dataset.id
      const row=find(id)
      if(!row)return
      clearSelection()
      if(row.kind==='book'){
        if(pin.dataset.kind==='rootDoc')actions.treeMenu?.([id],find,e.clientX,e.clientY,'rootDoc')
        return
      }
      menu(id,e.clientX,e.clientY,true)
      return
    }
    if(e.target.closest('.pins'))return
    const row=e.target.closest('.row')
    const id=row?row.querySelector('.label')?.dataset.id:currentDir()
    if(!id)return
    e.preventDefault()
    e.stopPropagation()
    if(!row)clearSelection()
    menu(id,e.clientX,e.clientY,!!row)
  }
  return {menu,context}
}
function keepMoveDirectory(passive,open,dir,find){
  if(!passive)return false
  let row=find(open)
  if(row?.kind!=='note')return false
  while(row?.kind==='note')row=find(row.parentId)
  return !!row&&row.id!==dir
}
// Compute the new directory, expansion and candidate selection before
// touching the DOM. draw() trims candidates against the visible projection.
function moveViewState(plan,find,dir){
  const primary=find(plan.id),target=locationFor(find,plan.id)
  if(!primary||!target)return null
  const expand=new Set(target.expand),selected=[]
  if(plan.ids.length>1)for(const id of plan.ids){
    const loc=locationFor(find,id)
    if(!loc||find(id)?.kind!==primary.kind)continue
    if(primary.kind==='note'&&loc.dir!==target.dir)continue
    if(loc.dir===target.dir)for(const k of loc.expand)expand.add(k)
    selected.push(id)
  }
  return {dir:target.dir,expand:[...expand],selected,anchor:plan.id}
}
// Chromium can drain microtasks between the capture listener and SiYuan's
// shortcut listener. Keep this one click eligible until dispatch is over.
function watchTitleKeys(doc,list,pending,options){
  const win=doc.defaultView
  let timer
  options.signal.addEventListener('abort',()=>win.clearTimeout(timer),{once:true})
  doc.addEventListener('keydown',e=>{
    if(e.key==='Tab'||e.key==='Escape')return pending.stop()
    if(list.contains(e.target))return
    if(e.target!==doc.body||e.isComposing||e.keyCode===229)return pending.stop()
    if(['Alt','Meta','Control','Shift'].includes(e.key))return
    if(timer!==undefined&&!pending.move)return pending.stop()
    timer=win.setTimeout(()=>{if(!pending.move)pending.stop()},0)
  },options)
}
function focusedTitle(list,element){
  return element&&list.contains(element)&&element.matches('.label[data-act="note"]')?element.dataset.id:null
}

// A delayed move may finish after the user has moved on to another
// pane, the editor or a search. In that case only refresh the tree.
function navigationRevision(doc,signal){
  let revision=0
  const changed=()=>{revision++}
  for(const type of ['pointerdown','keydown','input']){
    doc.addEventListener(type,changed,{capture:true,signal})
  }
  return ()=>revision
}

// Touch only the style of the live binding. Never replace a selected or dragged row.
function paintLevelIcon(level,locate,actions){
  const entry=level.dataset.navEntry
  if(!entry)return
  const location=locate(entry.slice(entry.indexOf('/')+1))
  const source=location&&actions.iconSource?.(location)
  if(source){
    if(level.dataset.navSource!==source)level.dataset.navSource=source
  }else if(level.dataset.navSource)delete level.dataset.navSource
  applyIconInk(level.style,source&&actions.iconInk?.(source,entry))
}
function paintLevel(level,find,locate,actions){
  const entry=level.dataset.navEntry
  if(!entry)return
  const row=find(entry.slice(entry.indexOf('/')+1))
  if(!row||treeEntry(row)!==entry)return
  const style=actions.style?.(row)||{}
  level.style.setProperty('--ink',style.color||'inherit')
  level.style.setProperty('--wash',style.background||'transparent')
  level.querySelector('.row')?.classList.toggle('tinted',!!style.background)
  paintLevelIcon(level,locate,actions)
}

// A burst belongs to the directory and connection where it started. Both
// lists share one trailing timer, including when the user changes folders.
function scrollWriter(send,clock=Date.now,arm=setTimeout,cancel=clearTimeout){
  let timer,last=-Infinity,stamp,left
  const right=new Map(),sources=new Map()
  function clear(){
    cancel(timer);right.clear();sources.clear();stamp=undefined;left=undefined
  }
  function flush(){
    if(left===undefined&&!right.size)return
    const change={},origin=stamp
    if(left!==undefined)change.left=left
    if(right.size)change.positions=[...right]
    // A single drag can pause across multiple flushes. Only advance its own
    // expected value. The detached batch retains its original conflict check.
    for(const [dir,source] of sources){
      if(!source.before)continue
      if(dir===null)source.before.left=left
      else{
        const rows=new Map(source.before.positions||[])
        rows.set(dir,right.get(dir))
        source.before.positions=[...rows]
      }
    }
    clear();last=clock()
    send(change,origin)
  }
  function record(directory,top,origin){
    if(!origin?.key)return
    if(stamp&&(origin.session!==stamp.session||origin.key!==stamp.key))clear()
    if(!stamp)stamp={...origin,before:{...origin.before}}
    if(origin.before){
      if(directory==null)stamp.before.left=origin.before.left
      else{
        const starts=new Map(stamp.before.positions||[])
        const next=new Map(origin.before.positions||[])
        if(next.has(directory))starts.set(directory,next.get(directory))
        else starts.delete(directory)
        stamp.before.positions=[...starts]
      }
    }
    sources.set(directory??null,origin)
    if(directory==null)left=top
    else{
      right.delete(directory);right.set(directory,top)
      if(right.size>100){const first=right.keys().next().value;right.delete(first);sources.delete(first)}
    }
    cancel(timer)
    timer=arm(flush,Math.max(160,last+2000-clock()))
  }
  return {record,clear,flush}
}

function scrollInput(e){
  if(!e.isTrusted||e.ctrlKey||e.metaKey)return false
  if(e.type==='wheel')return !!e.deltaY
  if(e.type==='touchmove')return true
  const list=e.currentTarget
  if(e.type==='keydown')return ['PageUp','PageDown','Home','End','ArrowUp','ArrowDown',' '].includes(e.key)&&e.target===list
  if(e.type!=='pointerdown'||e.target!==list||e.button!==0)return false
  const rect=list.getBoundingClientRect()
  return e.clientX>=rect.right-Math.max(12,list.offsetWidth-list.clientWidth)
}

function mount(root,rows,actions={}){
  const inputLife=new AbortController()
  const revision=navigationRevision(root.ownerDocument,inputLife.signal)
  const live=!!actions.live
  let index=new Map(rows.map(row=>[row.id,row]))
  const find=id=>index.get(id)
  const firstDir=()=>rows.find(row=>row.kind==='book'&&row.id===actions.currentBook)?.id
    ??rows.find(row=>row.kind==='note'||row.kind==='folder')?.parentId??rows[0]?.id
  const icons={
    notebookMenu:'M12 4v.4m0 7.4v.4m0 7.4v.4',
    mode:'M3 3h6v5H3zM6 8v11h7M6 12h7M13 9h8v5h-8zM13 17h8v5h-8z',
    palette:'M12 3a9 9 0 100 18c1.5 0 2-1.5 1.2-2.6-1.4-2 .2-3.4 1.8-3.4h2c3 0 4-2 4-4 0-4-4-8-9-8ZM7 12h.5M9 8h.5M14 7h.5M17 10h.5',
    search:'M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
    sort:'M6 4v16m-4-4 4 4 4-4M12 5h10M12 10h7M12 15h4',
    settings:'M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
    branch:'M5 3v14h6M5 8h6M14 5h6v6h-6zM14 14h6v6h-6z',
    close:'M6 6l12 12M6 18 18 6',
    arrow:'M9 6l6 6-6 6', left:'M15 6l-6 6 6 6',
    pane:'M4 3h16a1 1 0 011 1v16a1 1 0 01-1 1H4a1 1 0 01-1-1V4a1 1 0 011-1M10 3v18',
    collapse:'M6 4l6 5 6-5M6 20l6-5 6 5',
    expand:'M6 9l6-5 6 5M6 15l6 5 6-5',
    folder:'M2 6a2 2 0 012-2h5l2.5 3H20a2 2 0 012 2v9a2 2 0 01-2 2H4a2 2 0 01-2-2Z',
    doc:'M6 2h8l5 5v14a1 1 0 01-1 1H6a1 1 0 01-1-1V3a1 1 0 011-1M13 2v6h6M9 12h6M9 16h5',
    manage:'M2 6a2 2 0 012-2h5l2.5 3H20a2 2 0 012 2v9a2 2 0 01-2 2H4a2 2 0 01-2-2ZM12 10v7m-3.5-3.5h7',
    undo:'M9 4 4 9l5 5M4 9h10a6 6 0 010 12h-3',
    reset:'M3 10a9 9 0 119 11 9 9 0 01-8-5M3 4v6h6',
    more:'M4 10V4h6m4 0h6v6M4 14v6h6m4 0h6v-6',
    less:'M4 10h6V4m4 0v6h6M4 14h6v6m4 0v-6h6'
  }
  const nativeIcons={settings:'iconSettings',search:'iconSearch',sort:'iconSort'}
  const svg=(name,cls='')=>live&&nativeIcons[name]&&document.getElementById(nativeIcons[name])
    ?'<svg class="native-icon" aria-hidden="true"><use href="#'+nativeIcons[name]+'"></use></svg>'
    :name==='locate'
    ?'<svg aria-hidden="true"><use href="#iconFocus"></use></svg>'
    :name==='notebookMenu'?'<svg aria-hidden="true" viewBox="0 0 24 24"><path style="stroke-width:4" d="'+icons[name]+'"/></svg>'
    :'<svg aria-hidden="true" class="'+cls+'" viewBox="0 0 24 24"><path d="'+icons[name]+'"/></svg>'
  const safe=str=>String(str).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
  const button=(name,label,act,id='')=>'<button title="'+label+'" aria-label="'+label+'" data-act="'+act+'" data-id="'+safe(id)+'">'+svg(name)+'</button>'
  const $=q=>root.querySelector(q)
  const initial=()=>live?{dir:firstDir(),open:null,full:false,expanded:new Set(),hidden:'',ratio:.49,end:1}:({dir:'travel',open:'packing',expanded:new Set(['life','travel']),hidden:'',full:false,ratio:Math.min(.265,Math.max(.20,245/root.clientWidth)),end:Math.min(.53,Math.max(.40,490/root.clientWidth))})
  let s=initial()
  const selected=new Set()
  let deferred=false,pinsPending=false,menuRevision=0
  const gesturing=()=>drag?.engaged()||stopShortcuts?.engaged()||$('.grip.drag')
  function resume(){
    if(disposed)return
    if(pinsPending&&!drag?.engaged())drawPins()
    if(!deferred||marking||selected.size||gesturing())return
    deferred=false
    actions.resumeLocation?.()
  }
  // Releasing pointer capture may flush a queued regroup or locator event.
  // Validate the IDs in the new view, not the old hover snapshot.
  function drop(plan,cached){
    if(disposed||marking||actions.waitingForTree?.()||cached.rows!==rows)return
    if(!canDrop(plan,pins,fixedIds,visible)){
      actions.notify?.('列表已变化或置顶尚未读回，请核对后再拖动。')
      return
    }
    titleGate.cancel()
    const snapshot=[...selected]
    const keyboard=['indent','outdent'].includes(plan.intent?.type)
    const current=()=>!disposed&&!marking&&cached.rows===rows&&visibleRoot()&&
      (!keyboard||!searching&&!gesturing()&&root.ownerDocument.hasFocus()&&
        root.ownerDocument.activeElement?.matches('.label[data-act="note"]')&&
        root.ownerDocument.activeElement.dataset.id===plan.id&&
        noteList.contains(root.ownerDocument.activeElement))&&
      snapshot.length===selected.size&&snapshot.every(k=>selected.has(k))&&
      (plan.kind!=='note'||!query&&prefs.options.sort==='native')&&canDrop(plan,pins,fixedIds,visible)
    if(current())actions.move(plan,rows,cached,{root,current,navigationRevision:revision})
  }
  const drag=actions.move?bindRowDrag(root,()=>actions.waitingForTree?.()?null:rows,selected,drop,resume):null
  let sorting={}
  let anchor=null,single=false
  const prefs=actions.prefs||createPreferences('',undefined,undefined,true)
  const old=layoutFor(prefs.layout,prefs.options,find)
  if(old.dir){s.dir=old.dir;if(!live)s.open=find(prefs.layout.open)?.id||s.dir}
  if(old.expanded&&Array.isArray(prefs.layout.expanded))s.expanded=new Set(old.expanded)
  for(const k of ['ratio','hidden','end'])if(old[k]!==undefined)s[k]=old[k]
  let leftTop=old.left||0,saveTimer,query='',searching=false
  const positions=new Map(old.positions)
  function remember(){
    if(live)for(const list of gestures.keys())scheduleSave({currentTarget:list})
    if(s.hidden!=='left'&&navList.clientHeight)leftTop=navList.scrollTop
    if(s.hidden!=='right'&&!query&&s.dir&&noteList.clientHeight){
      positions.delete(s.dir)
      positions.set(s.dir,noteList.scrollTop)
      if(positions.size>100)positions.delete(positions.keys().next().value)
    }
  }
  function restore(switched=false){
    gestures.clear()
    if(switched&&!prefs.options.rememberScroll)positions.clear()
    if(s.hidden!=='left')navList.scrollTop=leftTop
    if(s.hidden!=='right')noteList.scrollTop=query?0:positions.get(s.dir)||0
  }
  let widthGeneration
  const scroll=scrollWriter((data,origin)=>void prefs.save(data,null,['scroll'],{scroll:origin}))
  const gestures=new Map()
  function cancelScroll(){gestures.clear();scroll.clear();clearTimeout(saveTimer)}
  function layoutSnapshot(){
    return {ratio:s.ratio,end:s.end,hidden:s.hidden||'',expanded:[...s.expanded],dir:s.dir}
  }
  let viewBaseline=layoutSnapshot()
  function save(mode='user'){
    if(!live){
      clearTimeout(saveTimer)
      remember()
      prefs.save({...layoutSnapshot(),open:s.open,left:leftTop,positions:[...positions]})
      return
    }
    const next=layoutSnapshot(),previous=viewBaseline
    viewBaseline=next
    if(mode!=='user')return
    const data={},dirty=[]
    if(next.dir!==previous.dir&&next.dir)data.dir=next.dir
    if(JSON.stringify(next.expanded)!==JSON.stringify(previous.expanded))data.expanded=next.expanded
    if(Object.keys(data).length)dirty.push('tree')
    for(const k of ['ratio','end','hidden'])if(next[k]!==previous[k])data[k]=next[k]
    if(['ratio','end','hidden'].some(k=>Object.hasOwn(data,k)))dirty.push('width')
    const versions=widthGeneration?{width:widthGeneration}:{}
    if(dirty.length)void prefs.save(data,null,dirty,versions,previous)
  }
  function captureScroll(list){
    const gesture=gestures.get(list)
    if(!gesture||!prefs.options.rememberScroll||!list.clientHeight)return
    if(list===noteList&&(query||!s.dir||gesture.dir!==s.dir))return
    const top=list.scrollTop
    if(gesture.top===top)return
    gesture.top=top
    scroll.record(list===navList?null:gesture.dir,top,gesture.stamp)
    if(list===navList)leftTop=top
    else{
      positions.delete(s.dir);positions.set(s.dir,top)
      if(positions.size>100)positions.delete(positions.keys().next().value)
    }
  }
  function scheduleSave(e){
    if(!prefs.options.rememberScroll)return
    if(!live){clearTimeout(saveTimer);saveTimer=setTimeout(save,160);return}
    const list=e.currentTarget,gesture=gestures.get(list)
    if(!gesture)return
    if(!gesture.drag&&Date.now()>gesture.until){gestures.delete(list);return}
    gesture.until=Date.now()+800
    captureScroll(list)
  }
  function scrollIntent(e){
    if(!live||!prefs.options.rememberScroll||!scrollInput(e))return
    const list=e.currentTarget
    if(list===noteList&&(query||!s.dir))return
    const stamp=prefs.capture('scroll'),prev=gestures.get(list)
    // The compositor may have advanced scrollTop before the wheel handler.
    // Compare with the last observed position, not the wheel-time reading.
    const dir=list===noteList?s.dir:null
    const prior=prev?.dir===dir&&prev.stamp.session===stamp.session&&prev.stamp.key===stamp.key?
      prev.top:(dir===null?leftTop:positions.get(dir)??0)
    gestures.set(list,{stamp,dir,top:prior,drag:e.type==='pointerdown',until:Date.now()+800})
    captureScroll(list)
  }
  function finishDrag(){
    for(const [list,g] of gestures)if(g.drag){captureScroll(list);g.drag=false;g.until=Date.now()+160}
  }
  function flushScroll(){
    if(!live)return
    for(const list of gestures.keys())scheduleSave({currentTarget:list})
    scroll.flush()
  }
  function applyQuick(){
    if(!live)return
    root.toggleAttribute('data-nav-more',prefs.options.showMore)
    root.toggleAttribute('data-nav-add',prefs.options.showAdd)
  }
  function projection(){
    const pinned=!query&&pins?.length?new Set(visiblePins(pins,find).filter(r=>r.kind==='note').map(r=>r.id)):null
    return project(rows,s.dir,s.expanded,{...prefs.options,query,pinned})
  }
  root.innerHTML='<div class="panes"><section class="nav"><header></header><div class="mark-tools" hidden></div><div class="shortcut-box" hidden></div><div class="scroll"></div></section><div class="grip" tabindex="0" role="separator" aria-label="调整目录宽度" aria-orientation="vertical" title="拖动调整宽度，双击恢复"></div><section class="list"><header></header><div class="filter" hidden>'+svg('search')+'<input type="text" aria-label="搜索当前目录笔记" placeholder="搜索笔记标题" autocomplete="off" spellcheck="false"><output aria-live="polite"></output>'+button('close','关闭搜索','clear')+'</div><div class="scroll"></div></section>'+(live?'':'<div class="grip editor-grip"  tabindex="0" role="separator" aria-label="调整正文宽度" aria-orientation="vertical" title="拖动调整正文宽度，双击恢复"></div><article></article>')+'</div><footer></footer>'
  const navList=$('.nav .scroll'),noteList=$('.list .scroll'),input=$('.filter input')
  const titleGate=clickDelay()
  const titleInput=bindTitleInput(input,filter)
  function clearFilter(){
    searching=false
    query=input.value=''
    titleInput.reset()
  }
  function filter(){
    titleGate.cancel()
    if(disposed||!searching)return
    if(!query)remember()
    query=input.value.normalize('NFKC').trim()
    anchor=null
    selected.clear()
    draw()
    noteList.scrollTop=query?0:positions.get(s.dir)||0
  }
  input.onkeydown=e=>{
    e.stopPropagation()
    if(titleInput.composing()||e.isComposing||e.keyCode===229)return
    if(e.key==='Escape'){e.preventDefault();clearFilter();draw();restore();$('[data-act=search]').focus()}
    if(e.key==='Enter'){e.preventDefault();noteList.querySelector('.label')?.click()}
  }
  function locateRow(id){
    const row=find(id)
    return row?documentLocation(row,find,'  /  '):null
  }
  function path(id){return locateRow(id)?.label||''}
  function iconFor(row){
    const icon=treeIcon(row,live?window.siyuan:null)
    const fallback=live&&document.getElementById(icon.symbol)
      ?'<svg aria-hidden="true" class="native-icon tree-icon"><use href="#'+icon.symbol+'"></use></svg>'
      :svg(row.kind==='book'||row.hasSubDocs?'folder':'doc','tree-icon')
    if(!icon.src&&!icon.text)return fallback
    if(icon.text)return '<span class="sy-emoji" aria-hidden="true">'+safe(icon.text)+'</span>'
    return '<span class="sy-image" aria-hidden="true"><img alt="" draggable="false" loading="lazy" src="'+safe(icon.src)+'">'+fallback+'</span>'
  }
  const stopImages=watchImageReadiness(root)
  let pins=live?undefined:[],pinsCollapsed=false,marking=false,saving=null,disposed=false
  let fixedIds=new Set(),browseMode='normal',browsing=false
  function markTools(){
    const box=$('.mark-tools')
    const anchor=s.hidden==='left'?$('.list .filter'):shortcutBox
    if(box.nextElementSibling!==anchor)anchor.before(box)
    box.hidden=!marking
    root.classList.toggle('marking',marking)
    box.setAttribute('role','status')
    box.textContent=marking?(saving?'保存中 · '+saving.title:'标记模式 · 点击标题切换类型'):''
    box.title=saving?.label||box.textContent
    if(marking&&!saving){
      const exit=document.createElement('button')
      exit.textContent='退出'
      exit.dataset.act='leave-mode'
      exit.setAttribute('aria-label','退出标记模式')
      box.prepend(exit)
    }
  }
  function mode(next){
    titleGate.cancel()
    if(saving||disposed||!root.isConnected)return
    const state=browseSelection(browseMode,next)
    selected.clear()
    anchor=null
    browseMode=state.mode
    marking=state.marking
    draw()
  }
  async function markTitle(id){
    if(actions.waitingForTree?.())return actions.notify?.('请等待目录更新或刷新后再标记。')
    if(saving||disposed||!visible(id))return
    try{
      const row=describeTarget(id,find)
      if(!row||row.kind==='book')return
      selected.clear()
      anchor=null
      saving=row
      draw()
      await actions.markOne(row,()=>!disposed&&root.isConnected)
    }catch{
      if(!disposed){
        actions.notify?.('标记结果未确认 · '+(saving?.label||'')+' · '+id+'，请刷新核对。')
        actions.refresh?.()
      }
    }finally{
      saving=null
      if(!disposed)markTools()
    }
  }
  const shortcutBox=$('.shortcut-box'),shortcuts=actions.shortcuts
  let shortcutsCollapsed=false
  const stopShortcuts=shortcuts&&bindShortcutDrag(shortcutBox,shortcuts,actions.notify,resume)
  function drawShortcuts(){
    if(!shortcuts||disposed)return
    stopShortcuts?.cancel()
    const ids=shortcuts.list()
    shortcutBox.hidden=!ids.length||s.hidden==='left'
    if(shortcutBox.hidden){shortcutBox.replaceChildren();return}
    const top=shortcutBox.querySelector('.shortcut-list')?.scrollTop||0
    const head='<button class="shortcut-heading" data-act="shortcuts" aria-expanded="'+!shortcutsCollapsed+'">'+svg('arrow')+' ☆ 快捷方式</button>'
    shortcutBox.innerHTML=head+(shortcutsCollapsed?'':'<div class="shortcut-list">'+ids.map(id=>{
      const row=find(id),ok=row&&row.kind!=='book'
      const style=ok&&actions.style?.(row)||{}
      const label=ok?row.title:'暂不可用'
      const icon=ok?iconFor(row):'?'
      const title=ok?path(id):'笔记本已关闭或文档已失效 · '+id
      return '<div class="shortcut-row" data-key="'+safe(id)+'" style="--ink:'+(style.color||'inherit')+';--wash:'+(style.background||'transparent')+'">'+
        '<button data-act="jump" data-id="'+safe(id)+'" title="'+safe(title)+'">'+icon+'<span>'+safe(label)+'</span></button>'+
        '<button data-act="unshortcut" data-id="'+safe(id)+'" title="从快捷方式移除" aria-label="移除快捷方式 '+safe(label)+'">×</button></div>'
    }).join('')+'</div>')
    if(!shortcutsCollapsed)shortcutBox.querySelector('.shortcut-list').scrollTop=top
  }
  shortcuts?.listeners.add(drawShortcuts)
  function jump(id){
    const row=find(id)
    if(!row||row.kind==='book'||!locationFor(find,id)){
      actions.notify?.('文档不可用，请确认笔记本已打开或刷新目录。')
      return
    }
    const browse=row.kind==='folder'&&browseMode==='folder'
    if(browse)actions.cancelPending?.()
    if(reveal(id,false,browse,'shortcut')&&!browse)actions.open?.(id)
  }
  function drawPins(){
    if(drag?.engaged()){pinsPending=true;return}
    pinsPending=false
    const doc=root.ownerDocument,focus=focusedTitle(noteList,doc.activeElement)
    drawList(noteList,projection().notes,false)
    reconcileSelection()
    if(focus&&visible(focus)&&doc.activeElement===doc.body)
      noteList.querySelector('.label[data-id="'+CSS.escape(focus)+'"]')?.focus({preventScroll:true})
    const crumb=$('footer .crumb')
    if(crumb)crumb.textContent=selected.size?'已选 '+selected.size+' 项':path(s.dir)
  }
  function drawRow(r,isDir){
    const on=r.id===(isDir?s.dir:s.open)
    const name=(r.placement==='invalid'?'⚠ 标记异常 · ':'')+
      (isDir?safe(r.title):markedTitle(r.title,query,safe))
    const style=actions.style?.(r)||{}
    const quick=(act,title,text)=>'<button class="quick" data-act="'+act+'" title="'+title+'" aria-label="'+title+'" data-id="'+safe(r.id)+'">'+text+'</button>'
    const tools=live&&!marking?quick('more','更多操作','⋮')+quick('add','快速新建','＋'):''
    const count=isDir&&r.count?'<small>'+r.count+'</small>':''
    const twist=r.hasChildren?button('arrow',(r.expanded?'折叠':'展开')+name,'toggle',r.id)
      .replace('title="','title="按住 Alt 点击展开整个分支 · '):'<i></i>'
    const icon=iconFor(r)
    const location=locateRow(r.id)
    // Use the real notebook even when search, pins or placement hide a parent.
    const glyph=live?' data-toolbox-glyph="'+toolboxGlyph(r)+'"'+(r.icon?' data-custom-icon':''):''
    const source=live&&location&&actions.iconSource?.(location)
    const key=treeEntry(r)
    const ink=source&&actions.iconInk?.(source,key)
    const vars=ink?';--two-nav-icon-light:'+ink.light+';--two-nav-icon-dark:'+ink.dark:''
    const entry=live&&location?' data-nav-entry="'+safe(key)+'" data-nav-book="'+safe(location.book)+'"'+
      (source?' data-nav-source="'+safe(source)+'"':''):''
    return '<div class="level"'+glyph+entry+' style="--depth:'+r.depth+';--ink:'+(style.color||'inherit')+';--wash:'+(style.background||'transparent')+vars+'"><div class="row'+(style.background?' tinted':'')+' d'+r.depth+(on?' active':'')+(selected.has(r.id)?' picked':'')+(r.expanded?' expanded':'')+'">'+twist+
    '<button class="label"'+(isDir&&r.count?' data-notes="true"':'')+' data-kind="'+r.kind+'" aria-pressed="'+on+'" data-id="'+safe(r.id)+'" data-act="'+(isDir?'dir':'note')+'" title="'+safe(location?.label||'')+'">'+icon+'<span class="title">'+name+'</span>'+count+'</button>'+tools+'</div></div>'
  }
  const visibleIds=new Map()
  function visible(id){
    const right=find(id)?.kind==='note'
    return !disposed&&root.isConnected&&shownPage(s.hidden,right?'right':'left')&&!!visibleIds.get(right?noteList:navList)?.includes(id)
  }
  function reconcileSelection(){
    const size=selected.size
    anchor=trimSelection(selected,anchor,visible)
    if(size!==selected.size){
      for(const el of root.querySelectorAll('.row.picked')){
        if(!selected.has(el.querySelector('.label')?.dataset.id))el.classList.remove('picked')
      }
    }
  }
  // Visible rows first, including pins. A source can stay the same but
  // change shade. Rows outside the viewport pick up the new ink on scroll.
  const recolor=new Map()
  function paintWindow(list){
    const levels=recolor.get(list)
    if(!levels?.length||disposed||!list.clientHeight)return
    const {top,bottom}=list.getBoundingClientRect()
    let lo=0,hi=levels.length
    while(lo<hi){
      const mid=(lo+hi)>>>1
      if(levels[mid].getBoundingClientRect().bottom<top-72)lo=mid+1
      else hi=mid
    }
    let end=lo
    while(end<levels.length&&levels[end].getBoundingClientRect().top<bottom+72)end++
    for(let i=lo;i<end;i++){
      const level=levels[i]
      if(!level.isConnected||recolor.get(list)!==levels)continue
      const binding=level.dataset.navEntry
      if(levels.painted.get(level)===binding)continue
      paintLevelIcon(level,locateRow,actions)
      levels.painted.set(level,binding)
    }
  }
  function paintLooks({looks,iconsChanged}){
    for(const entry of looks){
      const escaped=CSS.escape(entry)
      for(const el of root.querySelectorAll('.level[data-nav-entry="'+escaped+'"]'))
        paintLevel(el,find,locateRow,actions)
      if(entry.startsWith('doc/')){
        const id=entry.slice(4),row=find(id),style=row&&actions.style(row)
        for(const el of root.querySelectorAll('.shortcut-row[data-key="'+CSS.escape(id)+'"]')){
          el.style.setProperty('--ink',style?.color||'inherit')
          el.style.setProperty('--wash',style?.background||'transparent')
        }
      }
    }
    if(!iconsChanged)return
    for(const list of [navList,noteList]){
      // drawList drops this cache and reorder rebuilds it in visual order.
      const levels=recolor.get(list)||Array.from(list.querySelectorAll('.level[data-nav-entry]'))
      levels.painted=new WeakMap()
      recolor.set(list,levels)
      paintWindow(list)
    }
  }
  function drawList(list,items,nav){
    gestures.clear()
    recolor.delete(list)
    if(!nav){
      fixedIds=new Set()
      list.classList.toggle('pins-unavailable',pins==null)
    }
    if(!nav&&live&&!query){
      const {fixed,rest}=partitionNotes(items,pins?.length?visiblePins(pins,find):[])
      if(fixed.length){
        list.innerHTML='<button class="fixed-heading" data-act="toggle-pins" aria-expanded="'+!pinsCollapsed+'">已固定'+svg('arrow')+'</button>'+
          (pinsCollapsed?'':fixed.map(r=>'<div class="fixed-row">'+drawRow(r,false)+'</div>').join(''))+
          (rest.length?'<div class="files-heading">文件</div>'+rest.map(r=>drawRow(r,false)).join(''):'')
        fixedIds=new Set(fixed.map(r=>r.id))
        visibleIds.set(list,(pinsCollapsed?rest:fixed.concat(rest)).map(r=>r.id))
        return
      }
    }
    list.innerHTML=items.map(r=>drawRow(r,nav)).join('')||'<div class="empty">'+(nav?'暂无打开的笔记本':query?'没有匹配的笔记':'暂无直属笔记')+'</div>'
    if(!nav&&pins===null&&!query)list.insertAdjacentHTML('afterbegin','<button data-act="retry-pins">置顶读取失败，点击重试</button>')
    visibleIds.set(list,items.map(r=>r.id))
  }
  function sortStatus(state){
    sorting=state
    const {pending,blocked,undo}=state
    const label=$('footer .sort-status'),back=$('footer [data-act=undo]')
    const message=blocked?'待核对':pending?(state.hierarchy?'正在处理移动':'保存中 '+pending):''
    if(label.textContent!==message)label.textContent=message
    label.classList.toggle('blocked',!!blocked)
    back.hidden=marking||!undo||blocked||!actions.undo
    back.title=back.hidden?'撤销排序':(state.hierarchy?'撤销移动 · ':'撤销排序 · ')+undo
    back.setAttribute('aria-label',back.title)
  }
  function draw(){
    menuRevision++
    drag?.clear()
    const focused=root.contains(document.activeElement)?document.activeElement:null
    markTools()
    drawShortcuts()
    const data=projection()
    const dir=find(s.dir),current=find(s.open)
    const prior=root.dataset.hidden
    root.dataset.hidden=s.hidden
    if(live){root.toggleAttribute('data-purple-selection',prefs.options.purpleSelection);applyQuick()}
    root.dataset.density=prefs.options.density
    const navPane=$('.nav'),listPane=$('.list')
    navPane.inert=!shownPage(s.hidden,'left')
    listPane.inert=!shownPage(s.hidden,'right')
    $('.filter').hidden=!searching
    $('.filter output').textContent=query?String(data.notes.length):''
    const clear=$('.filter [data-act=clear]')
    const help=prefs.options.nested?'按标题搜索当前目录及下级笔记，不跨文件夹':'按标题搜索当前目录直属笔记'
    clear.title=input.value?'清空搜索':help
    clear.setAttribute('aria-label',clear.title)
    clear.innerHTML=input.value?svg('close'):'ⓘ'
    const locked=query||prefs.options.sort!=='native'
    noteList.classList.toggle('display-order',!!locked)
    noteList.title=locked?'清空搜索并切回思源原顺序后可拖拽排序':''
    root.classList.toggle('full',showReaderOnly(live,s.full))
    for(const side of ['left','right']){
      const nav=side==='left',q=nav?'.nav':'.list',items=nav?data.directories:data.notes
      const any=items.some(item=>item.hasChildren&&item.expanded)
      const fold=items.some(item=>item.hasChildren)?button(any?'collapse':'expand',(any?'全部折叠':'全部展开')+(nav?'目录':'笔记'),'fold',side):''
      const currentId=nav?s.dir:s.open
      let currentRow=items.find(r=>r.id===currentId)
      if(!currentRow&&currentId&&(nav||!query)&&(find(currentId)?.kind==='note')!==nav){
        const full=project(rows,s.dir,new Set(index.keys()))
        currentRow=(nav?full.directories:full.notes).find(r=>r.id===currentId)
      }
      const branch=currentRow?.hasChildren?button('branch','展开当前分支','branch',currentId):''
      const order=navigatorSorts[prefs.options.sort]
      const sortControl=live
        ?(dir&&actions.treeMenu?button('sort',(prefs.options.sort==='native'?'':'当前仅双栏按'+order+' · ')+'对「'+safe(path(dir.id))+'」的子项使用思源排序','native-sort'):'')
        :'<label class="ordering'+(prefs.options.sort==='native'?'':' changed')+'" title="列表排序 · '+order+'">'+svg('sort')+
        '<select aria-label="笔记列表排序">'+sortOptions()+'</select></label>'
      const tools=nav?(actions.markOne?button('mode',marking?'标记模式':browseMode==='folder'?'文件夹模式':'正常模式','mode'):''):button('search',searching?'关闭标题搜索':'搜索当前目录笔记','search')+(marking?'':sortControl)+button('palette','外观','density')
      const title=nav?'目录导航':safe(dir?.title??'暂无打开的笔记本')
      const lead=nav
        ?(s.hidden?button('pane','恢复双栏','dual'):button('pane','收起目录','hide','left'))
        :(s.hidden?button('left','返回目录','back'):svg('folder'))
      $(q+' header').innerHTML=lead+'<strong title="'+title+'">'+title+'</strong>'+tools+branch+fold+
        (nav&&!marking&&actions.notebookMenu?button('notebookMenu','更多','notebook-menu'):'')+
        (nav||s.hidden?'':button('pane','收起笔记列表','hide','right'))
      if(!nav&&live)$('.list [data-act=native-sort]')?.classList.toggle('changed',prefs.options.sort!=='native')
      if(!nav&&!live){
        const sort=$('.ordering select')
        sort.value=prefs.options.sort
        sort.onchange=()=>prefs.apply({...prefs.options,sort:sort.value})
      }
      drawList($(q+' .scroll'),items,nav)
    }
    if(!live) $('article').innerHTML='<div class="cap">'+svg('doc')+ '<span title="'+safe(path(s.open))+'">'+safe(path(s.open))+'</span>'+button(s.full?'less':'more',s.full?'恢复导航和列表':'展开正文','full')+'</div><div class="body"><h2>'+safe(current.title)+'</h2><p>'+safe(current.body||(current.kind==='book'?'选择中栏笔记，查看示例正文。':'这篇示例文档还没有正文。'))+'</p></div>'
    reconcileSelection()
    const manage=!marking&&actions.commands&&dir?button('manage','文件夹管理','manage'):''
    $('footer').innerHTML=manage+button('settings','Two Navigator 设置','settings')+'<span class="crumb" title="'+safe(path(s.dir))+'">'+(selected.size?'已选 '+selected.size+' 项':safe(path(s.dir)))+'</span>'+
      '<span class="sort-status" role="status" aria-atomic="true"></span>'+button('undo','撤销排序','undo')+
      (live&&actions.locate?button('locate','定位当前笔记','locate'):'')+
      (live?button('reset','刷新文档树','refresh'):'<em>示例数据</em>'+button('reset','重置预览','reset'))
    // Keep the native editor selection available to getActiveEditor on click.
    const locate=$('[data-act=locate]')
    if(locate)locate.onmousedown=e=>e.preventDefault()
    sortStatus(sorting)
    if(focused){
      const next=focused.dataset.act?[...root.querySelectorAll('[data-act]')].find(b=>b.dataset.act===focused.dataset.act&&b.dataset.id===focused.dataset.id)
        :focused.isConnected&&!focused.hidden?focused:null
      if(next&&!(s.hidden&&next===grips[0])&&!next.closest('[inert],[hidden]'))next.focus({preventScroll:true})
      else if(prior!==s.hidden){
        const home=s.hidden==='left'?'.list [data-act=back]':s.hidden==='right'?'.nav [data-act=dual]':'.nav [data-act=hide]'
        $(home)?.focus({preventScroll:true})
      }
    }
    size()
    if(prior!==s.hidden)slidePage(prior,s.hidden)
    resume()
  }
  let animation
  function slidePage(from,to){
    animation?.cancel()
    animation=null
    if(!from||!to)return
    const entering=to==='left'?$('.list'):$('.nav')
    animation=entering.animate?.([{transform:'translateX('+(to==='left'?'100%':'-100%')+')'},{transform:'none'}],
      {duration:150,easing:'ease-out'})
  }
  const grips=[...root.querySelectorAll('.grip')]
  function size(){
    const width=root.clientWidth-(live&&!s.hidden?1:0)
    if(width<=0)return
    const leftMin=s.hidden==='left'?0:Math.min(185,width*(live ? .40 : .21))
    const midMin=s.hidden==='right'?0:Math.min(185,width*(live ? .40 : .21))
    const maxEnd=width-Math.min(330,width*.36)
    const end=live?width:Math.max(leftMin+midMin,Math.min(maxEnd,s.end*width))
    const left=s.hidden==='left'?0:s.hidden==='right'?end:
      Math.min(end-midMin,Math.max(leftMin,s.ratio*width))
    root.style.setProperty('--left',left+'px')
    root.style.setProperty('--middle',(end-left)+'px')
    grips[0].hidden=!!s.hidden
    grips[0].tabIndex=s.hidden?-1:0
    grips[0].setAttribute('aria-disabled',String(!!s.hidden))
    grips[0].setAttribute('aria-valuenow',Math.round(left/width*100))
    grips[1]?.setAttribute('aria-valuenow',Math.round(end/width*100))
    return {width,left,end,leftMin,midMin,maxEnd}
  }
  function clearSelection(){
    anchor=null
    if(selected.size){
      selected.clear()
      draw()
    }
  }
  const {menu,context:openContext}=navigationMenus(actions,find,selected,()=>s.dir,clearSelection,visible,
    ()=>disposed||!root.isConnected?null:menuRevision)
  function context(event){
    menuRevision++
    titleGate.cancel()
    if(marking&&!event.target.closest('input,select')){
      event.preventDefault()
      event.stopPropagation()
      actions.notify?.('请退出标记模式使用右键菜单。')
      return
    }
    openContext(event)
  }
  // openTab can blur the freshly redrawn button or focus its editor. Only
  // the originating mouse click may restore focus, never a later user action.
  let titleFocus
  function retainTitle(id){
    titleFocus?.stop()
    const doc=root.ownerDocument,win=doc.defaultView
    const turn=new AbortController()
    const options={signal:turn.signal,capture:true}
    const pending={id,stop,button}
    titleFocus=pending
    let frame
    const expiry=win.setTimeout(stop,1500)
    function stop(){
      turn.abort()
      win.clearTimeout(expiry)
      win.cancelAnimationFrame(frame)
      if(titleFocus===pending)titleFocus=null
    }
    for(const event of ['pointerdown','contextmenu','compositionstart','beforeinput'])
      doc.addEventListener(event,stop,options)
    watchTitleKeys(doc,noteList,pending,options)
    win.addEventListener('blur',stop,{signal:turn.signal})
    function button(){
      if(titleFocus!==pending||disposed||marking||searching||!visible(id)||s.open!==id||
         !doc.hasFocus()||gesturing()||fixedIds.has(id)||selected.size||
         doc.querySelector('dialog[open],.b3-dialog:not(.fn__none)'))return
      return noteList.querySelector('.label[data-act="note"][data-id="'+CSS.escape(id)+'"]')
    }
    function restore(){
      const target=button()
      if(!target)return
      const active=doc.activeElement
      if(active===target)return target
      if(active!==doc.body&&!(active?.closest('.protyle')&&actions.activeDocument?.()===id))return
      target.focus({preventScroll:true})
      return target
    }
    function finish(){
      const target=restore()
      if(!target||doc.activeElement!==target)return stop()
      // On a newly created tab openTab can resolve before rootID is set.
      // Wait only for this click, bounded by expiry and all the guards above.
      if(actions.activeDocument?.()!==id){
        frame=win.requestAnimationFrame(finish)
        return
      }
      stop()
      if(pending.move&&!saving&&!sorting.pending&&!sorting.blocked&&
         !window.siyuan?.menus?.menu?.element?.getClientRects().length)pending.move()
    }
    return ()=>{
      if(titleFocus!==pending)return
      restore()
      frame=win.requestAnimationFrame(finish)
    }
  }
  function chooseTitle(id,act,choice,detail){
    const directory=act==='dir'
    const switched=directory&&s.dir!==id
    anchor=beginTitle(selected,id)
    single=detail===1&&!marking
    s.full=false
    if(choice==='folders'){
      // A note's direct folders are projected into the tree, not the list.
      const child=rows.find(r=>r.parentId===id&&r.kind==='folder')
      const path=child&&locationFor(find,child.id)
      if(!path)return
      actions.cancelPending?.()
      remember()
      for(const parent of path.expand)s.expanded.add(parent)
      s.hidden=nextHidden(s.hidden,'back')
      draw()
      restore()
      navList.querySelector('.label[data-id="'+CSS.escape(child.id)+'"]')?.scrollIntoView({block:'nearest'})
      save()
      return
    }
    if(choice==='toggle'){
      actions.cancelPending?.()
      change(s,'toggle',id)
      draw()
      save()
      return
    }
    if(directory){
      remember()
      clearFilter()
      s.hidden=nextHidden(s.hidden,'enterList')
    }
    browsing=choice!=='open'
    if(browsing){
      actions.cancelPending?.()
      if(choice==='toggleFolder'&&detail<2)change(s,'toggle',id)
    }else{
      const keep=live&&!directory&&detail===1&&!searching&&!fixedIds.has(id)
      actions.open?.(id,keep?retainTitle(id):undefined)
    }
    change(s,act,id,live&&browsing?'folder':browseMode)
    draw()
    if(directory)restore(switched)
    save()
  }
  let lastTurn
  function guardTurn(e){
    if(e.button===0&&pageTail(lastTurn,e)){
      e.preventDefault()
      e.stopImmediatePropagation()
    }
  }
  function click(e){
    const before=s.hidden
    handleClick(e)
    if(before!==s.hidden&&e.detail)lastTurn={timeStamp:e.timeStamp,clientX:e.clientX,clientY:e.clientY}
  }
  function handleClick(e){
    const target=e.target.closest('button')
    if(!target)return
    const {act,id}=target.dataset
    if(disposed||!root.contains(target)||target.closest('[inert]'))return
    const title=act==='dir'||act==='note'
    menuRevision++
    if(!title||marking||e.ctrlKey||e.shiftKey||e.metaKey||e.altKey)titleGate.cancel()
    if(marking&&['add','more','native-sort','manage','undo'].includes(act))return
    if(saving&&['mode','dir','note'].includes(act))return
    if(act==='note'&&e.detail===1&&!marking&&!searching&&!fixedIds.has(id)){
      target.focus({preventScroll:true})
    }
    if(shortcuts&&['shortcuts','unshortcut','jump'].includes(act)){
      e.stopPropagation()
      if(saving)return
      if(act==='shortcuts'){shortcutsCollapsed=!shortcutsCollapsed;drawShortcuts()}
      else if(act==='jump')jump(id)
      else try{Promise.resolve(shortcuts.remove(id)).catch(err=>actions.notify?.(err.message))}catch(err){actions.notify?.(err.message)}
      return
    }
    if(act==='leave-mode'){mode('exit');return}
    if(act==='toggle-pins'){
      pinsCollapsed=!pinsCollapsed
      drawPins()
      $('.fixed-heading')?.focus({preventScroll:true})
      return
    }
    if(act==='retry-pins'){actions.refreshPins?.();return}
    if(act==='notebook-menu'&&!marking){
      e.stopPropagation()
      const {left,bottom}=target.getBoundingClientRect()
      actions.notebookMenu(left,bottom)
      return
    }
    if(act==='more'&&!prefs.options.showMore||act==='add'&&!prefs.options.showAdd)return
    if(act==='mode'||act==='more'||act==='add'){
      e.stopPropagation()
      const {left,bottom}=target.getBoundingClientRect()
      if(act==='add'&&e.detail>1)return
      if(act==='mode')actions.modeMenu([
        ['normal','正常模式','iconTwoNavigator'],['folder','文件夹模式','iconFolder'],['mark','标记文件夹','iconEdit']
      ].map(([key,label,icon])=>({label,icon,checked:key===(marking?'mark':browseMode),
        click:()=>mode(marking&&key==='mark'?'exit':key)})),left,bottom)
      else if(act==='more')menu(id,left,bottom,true)
      else if(find(id)&&visible(id)){
        const parent=describeTarget(id,find)
        actions.commands([id],parent.book,parent.kind,{parent}).find(i=>i.key==='new-note')?.click()
      }
      return
    }
    if(marking&&(act==='dir'||act==='note')&&find(id)?.kind!=='book'&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey){
      // Pointer capture retargets the release to the label. Check the actual hit.
      const title=target.querySelector('.title')
      if(isMarkClick(e,title,root.ownerDocument.elementFromPoint(e.clientX,e.clientY)))markTitle(id)
      // Keyboard activation (including search Enter) opens, never converts.
      if(e.detail!==0)return
    }
    if(act==='native-sort'){
      e.stopPropagation()
      const dir=find(s.dir)
      if(!dir||dir.kind==='note'||!actions.treeMenu)return
      const rect=target.getBoundingClientRect()
      clearSelection()
      const revision=menuRevision
      actions.treeMenu([dir.id],find,rect.left,rect.bottom,dir.kind,true,
        ()=>!disposed&&root.isConnected&&revision===menuRevision&&s.dir===dir.id&&s.hidden!=='right')
      return
    }
    if(act==='density'){
      e.stopPropagation()
      const rect=target.getBoundingClientRect()
      const show=actions.modeMenu||actions.menu
      const choices=[['standard','标准'],['compact','紧凑']]
      const open=()=>{
        const start=prefs.snapshot?.()
        show?.(choices.map(([density,label])=>({
        label,checked:prefs.options.density===density,
        click:()=>{
          if(!disposed&&root.isConnected)prefs.apply({...(start?.values||prefs.options),density},'density',start)
        }
      })),rect.left,rect.bottom)
      }
      if(prefs.beforeEdit)void prefs.beforeEdit().then(ok=>{if(ok&&!disposed)open()})
      else open()
      return
    }
    if(act==='settings'){e.stopPropagation();prefs.open();return}
    if(act==='locate'){
      e.stopPropagation()
      actions.locate()
      return
    }
    if(act==='undo'){
      e.stopPropagation()
      const prior=rows
      if(!target.hidden&&!actions.waitingForTree?.())actions.undo?.(rows,{root,navigationRevision:revision,current:()=>!disposed&&!marking&&rows===prior&&root.isConnected})
      return
    }
    if(act==='manage'){
      // SiYuan closes the newly opened menu if this same click reaches the document.
      e.stopPropagation()
      const rect=target.getBoundingClientRect()
      menu(selected.values().next().value??s.dir,rect.left,rect.bottom)
      return
    }
    if(actions.commands&&['dir','note'].includes(act)&&find(id)?.kind!=='book'&&
       (e.metaKey||e.ctrlKey||e.shiftKey)){
      const list=target.closest('.scroll')
      const ids=[...list.querySelectorAll('.label')].map(n=>n.dataset.id).filter(k=>find(k)?.kind!=='book')
      anchor=extendSelection(selected,ids,id,anchor,e.shiftKey,single)
      single=false
      draw()
      return
    }
    if(title){
      const item=find(id)
      if(!item||!visible(id))return
      const children=!!target.closest('.row')?.querySelector('[data-act=toggle]')
      const mode=actions.parentTitleMode?.()??0
      const folders=act==='note'&&!query&&!children&&mode!==0&&rows.some(r=>r.parentId===id&&r.kind==='folder')
      const args={kind:item.kind,children,notes:!!target.dataset.notes,folders,mode,browse:browseMode,single:!!s.hidden,keyboard:e.detail===0}
      const choice=titleAction(args)
      if(choice==='delay'){
        // Change the modifier-click anchor now. Only opening/toggling waits.
        const hadSelection=selected.size
        anchor=beginTitle(selected,id)
        single=true
        if(hadSelection){
          root.querySelectorAll('.row.picked').forEach(row=>row.classList.remove('picked'))
          $('footer .crumb').textContent=path(s.dir)
        }
        const hidden=s.hidden,dir=s.dir,expanded=s.expanded.has(id)
        const valid=()=>!disposed&&root.isConnected&&!gesturing()&&!marking&&!selected.size&&anchor===id&&visible(id)&&
          dir===s.dir&&hidden===s.hidden&&s.expanded.has(id)===expanded&&actions.parentTitleMode?.()===mode
        const once=titleAction({...args,mode:1})
        titleGate.press(id,valid,twice=>chooseTitle(id,act,twice?'open':once,twice?2:1))
      }else{
        titleGate.cancel()
        chooseTitle(id,act,choice,e.detail)
      }
      return
    }
    selected.clear()
    anchor=null
    single=false
    if(act==='search'||act==='clear'){
      if(act==='clear'){
        if(input.value){input.value='';titleInput.reset();filter()}
        else actions.notify?.(target.title)
        input.focus()
      }
      else if(searching){clearFilter();draw();restore()}
      else{remember();searching=true;draw();input.focus()}
      return
    }
    if(act==='refresh'){draw();actions.refresh?.();return}
    const branch=act==='branch'||(act==='toggle'&&e.altKey)
    if(branch){
      const all=project(rows,s.dir,new Set(index.keys()))
      expandBranch(find(id)?.kind==='note'?all.notes:all.directories,id,s.expanded)
    }
    if(act==='hide'||act==='dual'||act==='back'){
      remember()
      actions.cancelPending?.()
      deferred=false
      if(act==='hide')change(s,act,id)
      else s.hidden=nextHidden(s.hidden,act)
      draw()
      restore()
      save()
      return
    }
    if(act==='reset'){clearFilter();positions.clear();leftTop=0;s=initial();prefs.apply({});actions.reset?.();root.querySelectorAll('.scroll').forEach(el=>el.scrollTop=0)}
    if(act==='full') s.full=!s.full
    if(act==='fold'){
      const nav=id==='left'
      const subset=project(rows,s.dir,new Set(rows.map(r=>r.id)))[nav?'directories':'notes'].filter(r=>r.hasChildren)
      const visible=projection()[nav?'directories':'notes']
      const collapse=visible.some(r=>r.hasChildren&&r.expanded)
      subset.forEach(r=>collapse?s.expanded.delete(r.id):s.expanded.add(r.id))
      if(!nav) s.full=false
    }
    if(!branch)change(s,act,id)
    const top=$('.body')?.scrollTop
    draw()
    if(act==='branch')root.querySelector('.label[data-id="'+CSS.escape(id)+'"]')?.scrollIntoView({block:'nearest'})
    if(!live&&act!=='reset') $('.body').scrollTop=top
    save()
  }
  grips.forEach((grip,i)=>{
    function resize(px){
      const {width,left,end,leftMin,midMin,maxEnd}=size()
      if(i===0){
        s.ratio=Math.max(leftMin,Math.min(px,end-midMin))/width
      }else{
        s.end=Math.max((s.hidden?leftMin:left)+midMin,Math.min(px,maxEnd))/width
      }
      size()
    }
    grip.onpointerdown=e=>{widthGeneration=prefs.capture?.('width');grip.setPointerCapture(e.pointerId);grip.classList.add('drag')}
    grip.onpointermove=e=>{
      if(grip.hasPointerCapture(e.pointerId))resize(e.clientX-root.getBoundingClientRect().left-i)
    }
    grip.onlostpointercapture=()=>{grip.classList.remove('drag');save();widthGeneration=undefined;resume()}
    grip.ondblclick=()=>{s.ratio=initial().ratio;s.end=initial().end;size();save()}
    grip.onkeydown=e=>{
      if(!['ArrowLeft','ArrowRight'].includes(e.key))return
      e.preventDefault()
      const {left,end}=size()
      resize((i?end:left)+(e.key==='ArrowLeft'?-12:12))
      save()
    }
  })
  function preferencesChanged(prev,changed=[]){
    if(!changed.length&&prev.replayWelcome!==prefs.options.replayWelcome&&
      Object.keys(prev).every(k=>k==='replayWelcome'||prev[k]===prefs.options[k]))return
    if(changed.includes('scroll')){
      cancelScroll()
      positions.clear();leftTop=0
    }
    if(changed.length&&Object.keys(prev).every(k=>prev[k]===prefs.options[k]))return
    if(!prefs.options.rememberScroll||prev.rememberScroll!==prefs.options.rememberScroll){cancelScroll()}
    applyQuick()
    if(live&&Object.keys(prev).every(k=>['showMore','showAdd'].includes(k)||prev[k]===prefs.options[k]))return
    // A tint-only change must not replace focused nodes or clear multiselect.
    if(live&&prev.purpleSelection!==prefs.options.purpleSelection){
      root.toggleAttribute('data-purple-selection',prefs.options.purpleSelection)
      if(Object.keys(prev).every(k=>['purpleSelection','showMore','showAdd'].includes(k)||prev[k]===prefs.options[k]))return
    }
    titleGate.cancel()
    if(prev.density!==prefs.options.density){
      // Anchor the same visible row, including when headings or a search are present.
      const listTop=noteList.getBoundingClientRect().top
      const row=[...noteList.querySelectorAll('.row')].find(n=>n.getBoundingClientRect().bottom>listTop)
      const before=row?.getBoundingClientRect().top
      root.dataset.density=prefs.options.density
      if(row)noteList.scrollTop+=row.getBoundingClientRect().top-before
      if(Object.keys(prev).every(k=>k==='density'||prev[k]===prefs.options[k])){
        save('passive')
        return
      }
    }
    if(!prefs.options.rememberScroll){positions.clear();leftTop=0}
    selected.clear()
    anchor=null
    draw()
    if(prev.sort!==prefs.options.sort||query)noteList.scrollTop=0
    save('passive')
    if(prev.auto!==prefs.options.auto)actions.autoChanged?.()
  }
  prefs.listeners.add(preferencesChanged)
  navList.addEventListener('scroll',scheduleSave)
  noteList.addEventListener('scroll',scheduleSave)
  for(const list of [navList,noteList])for(const type of ['wheel','pointerdown','touchmove','keydown'])
    list.addEventListener(type,scrollIntent,{capture:true,passive:true,signal:inputLife.signal})
  for(const type of ['pointerup','pointercancel','blur'])window.addEventListener(type,finishDrag,{capture:true,signal:inputLife.signal})
  window.addEventListener('pagehide',flushScroll)
  for(const list of [navList,noteList])list.addEventListener('scroll',()=>paintWindow(list),{passive:true,signal:inputLife.signal})
  // Collapsing shortcuts exposes rows without resizing the outer dock.
  // Never update panel geometry in response to a list-only change.
  const observer=new ResizeObserver(entries=>{
    if(entries.some(e=>e.target===root)){
      size()
      for(const list of recolor.keys())paintWindow(list)
    }else for(const {target} of entries)paintWindow(target)
  })
  observer.observe(root)
  if(live){observer.observe(navList);observer.observe(noteList)}
  root.addEventListener('contextmenu',context)
  function keyTarget(event){
    const menu=window.siyuan?.menus?.menu?.element
    if(menu?.isConnected&&menu.getClientRects().length||root.ownerDocument.hasFocus?.()===false)return null
    const doc=root.ownerDocument
    const opening=event.target===doc.body&&doc.activeElement===doc.body&&!doc.body.isContentEditable
    const button=opening?titleFocus?.button():event.target?.closest?.('.label[data-act="note"]')
    if(!button||!opening&&doc.activeElement!==button||!noteList.contains(button)||
       button.closest('[inert],[hidden],.fixed-row')||!root.clientWidth||!root.clientHeight||
       disposed||searching||query||marking||saving||gesturing()||sorting.pending||sorting.blocked||
       prefs.options.sort!=='native'||!Array.isArray(pins)||root.ownerDocument.querySelector('dialog[open],.b3-dialog:not(.fn__none)'))return null
    const id=button.dataset.id
    const ids=keySelection(id,selected,k=>visible(k)&&find(k)?.kind==='note'&&!fixedIds.has(k))
    if(!ids)return null
    return type=>{
      titleGate.cancel()
      const cached=moveIndex(rows)
      const plan=planHierarchy(cached,{type,id,ids})
      if(!plan.allowed){actions.notify?.(plan.reason);return}
      if(titleFocus?.id===id){
        titleFocus.move??=()=>drop(plan,cached)
      }else drop(plan,cached)
    }
  }
  function cancelKey(e){if(e.key==='Escape')titleGate.cancel()}
  root.addEventListener('pointerdown',guardTurn,true)
  root.addEventListener('click',guardTurn,true)
  root.addEventListener('keydown',cancelKey,true)
  root.addEventListener('click',click)
  if(old.hidden==='right')actions.cancelPending?.()
  if(live&&prefs.options.auto&&hasSavedScroll(prefs,s.dir,s.hidden)){
    actions.restored?.(()=>revision()===0&&prefs.options.rememberScroll,id=>{
      // Highlight the active note without switching folders, expanding a
      // branch or bringing an offscreen row into view.
      if(find(id)?.kind!=='note'||locationFor(find,id)?.dir!==s.dir)return
      s.open=id
      if(visibleIds.has(noteList)){
        // A late editor can arrive after the first paint. Keep the current
        // scroll offsets, including any wheel input since mount.
        remember()
        draw()
        restore()
      }
    })
  }
  draw()
  restore()
  // This fast path is only for sibling permutations. Both projected lists
  // can change, e.g. a moved note may contain a folder shown on the left.
  function reorder(nextRows){
    titleGate.cancel()
    menuRevision++
    drag?.clear()
    rows=nextRows
    index=new Map(rows.map(row=>[row.id,row]))
    if(fixedIds.size||!pins){draw();return}
    const data=projection()
    const focused=document.activeElement,edits=[]
    for(const nav of [true,false]){
      const list=$(nav?'.nav .scroll':'.list .scroll')
      const items=nav?data.directories:data.notes,old=visibleIds.get(list)
      if(old?.length===items.length&&items.every((item,i)=>old[i]===item.id))continue
      // Read scroll positions before the first DOM change to avoid relayout.
      edits.push({list,items,nav,old,top:list.scrollTop})
    }
    for(const {list,items,nav,old} of edits){
      const positions=new Map(old?.map((id,i)=>[id,i]))
      const order=items.map(r=>positions.get(r.id))
      const nodes=Array.from(list.children)
      if(nodes.length!==items.length||positions.size!==items.length||order.includes(undefined)){
        drawList(list,items,nav)
        continue
      }
      const keep=stationaryRows(order)
      let before=null
      for(let i=order.length-1;i>=0;i--){
        const node=nodes[order[i]]
        if(!keep.has(i)){
          if(list.moveBefore)list.moveBefore(node,before)
          else list.insertBefore(node,before)
        }
        before=node
      }
      visibleIds.set(list,items.map(r=>r.id))
    }
    for(const {list,top} of edits){
      list.scrollTop=top
      if(recolor.has(list)){
        const levels=Array.from(list.querySelectorAll('.level[data-nav-entry]'))
        levels.painted=new WeakMap()
        recolor.set(list,levels)
        paintWindow(list)
      }
    }
    if(root.contains(focused)&&document.activeElement===document.body)focused.focus({preventScroll:true})
  }
  function update(nextRows,iconsOnly=false,passiveMove=false){
    // Structural updates can change the real parent chain. A purely visual
    // repaint may replace the button while the same document is still valid.
    if(!iconsOnly)titleGate.cancel()
    remember()
    const previous=index,previousDir=s.dir
    rows=nextRows
    index=new Map(rows.map(row=>[row.id,row]))
    if(!iconsOnly){
      const unchanged=id=>{
        for(let old=previous.get(id);old;old=previous.get(old.parentId)){
          const next=find(old.id)
          if(!next||next.parentId!==old.parentId||next.kind!==old.kind)return false
          if(old.kind==='book')return true
        }
        return false
      }
      anchor=trimSelection(selected,anchor,unchanged)
    }
    if(!find(s.dir)||find(s.dir).kind==='note'){
      let fallback=previous.get(s.dir)
      while(fallback&&(!find(fallback.id)||find(fallback.id).kind==='note')){
        fallback=previous.get(fallback.parentId)
      }
      s.dir=fallback?.id??firstDir()
    }
    if(!find(s.open))s.open=null
    if(keepMoveDirectory(passiveMove,s.open,s.dir,find))browsing=true
    if(!browsing&&find(s.open)?.kind==='note'){
      let parent=find(s.open)
      while(parent?.kind==='note')parent=find(parent.parentId)
      if(parent&&parent.id!==s.dir){
        s.dir=parent.id
        for(let ancestor=find(find(s.open).parentId);ancestor;ancestor=find(ancestor.parentId)){
          s.expanded.add(ancestor.id)
        }
      }
    }
    if(previousDir!==s.dir)clearFilter()
    draw()
    if(!query)restore(previousDir!==s.dir)
    save('passive')
  }
  function reveal(id,auto=false,browse=false,source=auto?'auto':'manual',move=null){
    // A background editor event must not interrupt a gesture or multiselect.
    if(auto&&(marking||selected.size||gesturing())){
      deferred=true
      return false
    }
    const target=move||locationFor(find,id)
    if(!target)return false
    titleGate.cancel()
    deferred=false
    browsing=browse
    const hadFilter=searching
    remember()
    const switching=s.dir!==target.dir
    const page=pageForTarget(s.hidden,find(id).kind,source,!switching&&s.open===id)
    const turning=page!==s.hidden
    if(!auto||switching||query&&!visibleIds.get(noteList)?.includes(id))clearFilter()
    const aligned=s.open===id&&s.dir===target.dir&&target.expand.every(parent=>s.expanded.has(parent))
    if(turning||!auto||!aligned||hadFilter!==searching){
      selected.clear()
      anchor=move?.anchor??null
      if(move)for(const id of move.selected)selected.add(id)
      for(const parent of target.expand)s.expanded.add(parent)
      s.dir=target.dir
      if(!browse)s.open=id
      s.hidden=page
      s.full=false
      draw()
      if(turning||switching||!auto)restore(switching)
    }
    if(pinsCollapsed&&!query&&fixedIds.has(id)&&(turning||!auto||!aligned)){
      pinsCollapsed=false
      drawPins()
    }
    for(const button of root.querySelectorAll('.label[aria-pressed=true]')){
      if(!button.closest('[inert]'))button.scrollIntoView({block:'nearest',inline:'nearest'})
    }
    save(auto||source==='depth'?'passive':'user')
    return true
  }
  function dispose(){
    inputLife.abort()
    titleFocus?.stop()
    titleGate.cancel()
    animation?.cancel()
    disposed=true
    flushScroll();cancelScroll()
    navList.removeEventListener('scroll',scheduleSave)
    noteList.removeEventListener('scroll',scheduleSave)
    window.removeEventListener('pagehide',flushScroll)
    prefs.listeners.delete(preferencesChanged)
    if(!actions.prefs)prefs.dispose()
    drag?.dispose()
    shortcuts?.listeners.delete(drawShortcuts)
    stopShortcuts?.()
    titleInput()
    input.onkeydown=null
    observer.disconnect()
    stopImages()
    root.removeEventListener('contextmenu',context)
    root.removeEventListener('pointerdown',guardTurn,true)
    root.removeEventListener('click',guardTurn,true)
    root.removeEventListener('keydown',cancelKey,true)
    root.removeEventListener('click',click)
    if(live)root.removeAttribute('data-purple-selection')
    root.replaceChildren()
  }
  dispose.navigationRevision=revision
  dispose.find=find
  dispose.engaged=gesturing
  dispose.paintLooks=paintLooks
  dispose.repaint=draw
  dispose.pins=items=>{if(JSON.stringify(items)===JSON.stringify(pins))return;pins=items;drawPins()}
  dispose.reveal=reveal
  dispose.currentItem=()=>!browsing&&find(s.open)?.kind==='note'?s.open:s.dir
  dispose.update=update
  dispose.reorder=reorder
  dispose.followMove=(plan,restoreFocus=false)=>{
    if(disposed||marking||!visibleRoot()||!find(plan.id))return
    const next=moveViewState(plan,find,s.dir)
    if(!next||!reveal(plan.id,false,false,'move',next))return
    single=!selected.size
    const el=root.querySelector('.label[data-id="'+CSS.escape(plan.id)+'"]')
    el?.scrollIntoView({block:'nearest',inline:'nearest'})
    if(restoreFocus)el?.focus({preventScroll:true})
    save()
  }
  function visibleRoot(){return root.isConnected&&root.clientWidth>0&&root.clientHeight>0}
  dispose.keyTarget=keyTarget
  dispose.sortStatus=sortStatus
  return dispose
}
module.exports={scrollWriter,scrollInput,hasSavedScroll,paintLevel,mount,watchTitleKeys,navigationRevision,moveViewState,focusedTitle,beginTitle,pageTail,nextHidden,shownPage,titleAction,clickDelay,pageForTarget,bindTitleInput,extendSelection,browseSelection,change,clampWidth,showReaderOnly,commonBook,navigationMenus,trimSelection,isMarkClick,canDrop,keepMoveDirectory}
