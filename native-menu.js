const {rowCreationLabel}=require('./folder-ui')
// Desktop openDocTreeMenu distinguishes a notebook by the absence of id.
// Use the source parent chain, never the visible depth or the current editor.
function treeMenuItems(ids,find,rootDoc=false){
  if(rootDoc){
    // Never fall back to the more powerful notebook menu on lookup failure.
    const [id]=ids
    const row=find(id)
    return ids.length===1&&row?.kind==='book'&&row.id===id?[{notebookId:id,id}]:null
  }
  if(!ids.length||new Set(ids).size!==ids.length)return null
  const items=[]
  for(const id of ids){
    let row=find(id)
    if(!row||row.id!==id)return null
    const seen=new Set()
    while(row.kind!=='book'){
      if(!['folder','note'].includes(row.kind)||seen.has(row.id))return null
      seen.add(row.id)
      row=find(row.parentId)
      if(!row)return null
    }
    if(row.id===id){
      if(ids.length!==1)return null
      items.push({notebookId:id})
    }else items.push({notebookId:row.id,id})
  }
  return items
}

// SiYuan 3.9 checks menu.data after every async lookup. While the popup
// is still hidden, Escape does not reach it. Only cancel our own lookup:
// the host clears removeCB before reusing the singleton for another menu.
function watchTreeLookup(win,cancelled){
  const menu=win?.siyuan?.menus?.menu
  const waiting=()=>menu&&menu===win.siyuan?.menus?.menu&&menu.data===win.document.body&&
    menu.element?.classList.contains('fn__none')&&typeof menu.remove==='function'
  if(!waiting()||menu.removeCB)return
  function release(){
    win.removeEventListener('keydown',onKey,true)
    win.removeEventListener('pointerdown',cancel,true)
    if(menu.removeCB===release)menu.removeCB=undefined
  }
  function cancel(){
    const owned=menu.removeCB===release&&waiting()
    release()
    if(owned){
      cancelled()
      menu.remove()
    }
  }
  function onKey(event){if(event.key==='Escape')cancel()}
  menu.removeCB=release
  win.addEventListener('keydown',onKey,true)
  win.addEventListener('pointerdown',cancel,true)
  return {cancel,release}
}

// The host owns the popup and all other plugins.
// A false result can mean a newer menu superseded this one. Never pop a
// second menu or retry against the active editor.
function guardMenuNodes(nodes,valid,notify,accepted){
  // Bind to this invocation's command nodes, never SiYuan's shared container.
  for(const node of nodes)node.addEventListener?.('click',event=>{
    try{if(valid()){accepted?.(event);return}}catch{/* Fail closed on a stale target. */}
    event.preventDefault()
    event.stopImmediatePropagation()
    notify('菜单目标已变化，请重新选择。')
  },true)
}
function showTreeMenu(open,notify,win){
  let sequence=0,disposed=false,pending
  const popup=()=>win?.siyuan?.menus?.menu
  const listOf=menu=>menu?.element?.querySelector?.(':scope > .b3-menu__items')
  async function show(items,x,y,kind,sort=false,appearance=null,deletion=null){
    if(disposed)return
    pending?.guard?.cancel()
    const ticket=++sequence
    pending=null
    if(items?.length){
      const current=pending={items,kind,appearance,sort,deletion,menu:popup()}
      try{
        const result=open({items,position:{x,y}})
        if(pending===current)current.guard=watchTreeLookup(win,()=>{
          if(pending===current){++sequence;pending=null}
        })
        if(await result){
          const menu=current.menu
          if(disposed||ticket!==sequence||!menu||popup()!==menu)return
          if(current.guard&&menu.removeCB!==current.guard.release)return
          if('data' in menu&&menu.data!==win.document.body)return
          // SiYuan applies menu preferences between the event and popup.
          // The first command can be hidden. Match any surviving original
          // node or the still-active cancellation hook for this exact call.
          const same=[...(listOf(menu)?.children||[])].some(node=>current.nodes?.has(node))
          if(!same&&!current.guard)return
          if(deletion&&(!current.nodes||current.stale||deletion.current&&!deletion.current())){
            menu.remove()
            notify('未能核对菜单目标，请重新选择。')
            return
          }
          if(sort){
            let shown=false
            try{shown=!!current.nodes&&revealNativeSort(win)}
            finally{
              if(!shown){
                menu.remove()
                notify('当前目录没有可用的原生排序选项')
              }
            }
          }else if(current.nodes){
            if(deletion){
              const list=listOf(menu)
              const buttons=[...list.querySelectorAll(':scope > button[data-id="delete"]')]
              if(buttons.some(button=>!current.nodes.has(button))){
                menu.remove()
                notify('删除命令已变化，请重新选择。')
                return
              }
              for(const button of buttons){
                let consumed=false
                button.addEventListener('click',event=>{
                  let allowed=false
                  try{
                    allowed=!consumed&&!disposed&&ticket===sequence&&popup()===menu&&
                      listOf(menu)===list&&button.parentElement===list&&deletion.valid()
                  }catch{/* Unverifiable batches must not proceed. */}
                  if(!allowed){
                    event.preventDefault()
                    event.stopImmediatePropagation()
                    if(!disposed)notify('选区或文档已变化，请刷新后重新选择。')
                    return
                  }
                  consumed=true
                  deletion.begin()
                },{capture:true})
              }
            }
            promoteNavigator(win,kind,items.length)
          }
          if(deletion?.current){
            const list=listOf(menu)
            // Keep document capture from redrawing this dock before the
            // source check, including for the native row submenu.
            if(!sort){
              const wrapper=list.querySelector(':scope > button[data-id="sort"]')
              if(wrapper)wrapper.dataset.twoNavSortOwner='1'
            }
            guardMenuNodes(list.children,()=>!disposed&&ticket===sequence&&popup()===menu&&
              listOf(menu)===list&&deletion.current(),notify,event=>{
                if(event.target.closest('button[data-two-nav-native-sort],[data-two-nav-sort-owner] > .b3-menu__submenu button[data-id]'))
                  deletion.onSort?.()
              })
          }
          return
        }
      }catch(error){
        if(!disposed&&ticket===sequence)console.warn('[siyuan-two-navigator] 原生菜单调用失败',error)
      }finally{
        current.guard?.release()
        if(ticket===sequence)pending=null
      }
    }
    if(!disposed&&ticket===sequence)notify('未能打开思源菜单，请刷新目录后重试。')
  }
  // Match only during the host's menu-build event. Never keep a target
  // for a later invocation from the original document tree.
  function matches(items){
    if(!pending||!Array.isArray(items)||pending.items.length!==items.length)return false
    return items.every(({id,notebookId,path},i)=>{
      const item=pending.items[i]
      if(item.notebookId!==notebookId)return false
      if(!item.id)return !id||id===notebookId&&path==='/'
      return item.id===id&&path!=='/'
    })
  }
  show.observe=detail=>{
    if(!matches(detail?.items)||pending.nodes||pending.menu!==popup())return false
    if(pending.guard&&pending.menu.removeCB!==pending.guard.release)return false
    const type=!pending.items[0].id?'notebook':pending.items.length===1?'doc':'docs'
    if(detail.type!==type)return false
    pending.nodes=new Set(listOf(pending.menu)?.children)
    if(pending.deletion?.paths?.some((path,i)=>detail.items[i].path!==path)){
      pending.stale=true
      pending.appearance=null
    }
    return true
  }
  show.kindFor=items=>matches(items)?pending.kind:null
  show.appearance=items=>matches(items)&&pending.appearance
  show.targetsFor=items=>matches(items)&&!pending.stale?pending.deletion?.targets:null
  show.commandGuard=items=>matches(items)&&pending.deletion?.valid
  show.dispose=()=>{disposed=true;pending?.guard?.cancel();pending=null}
  return show
}

// Keep the real command nodes and their handlers, never replay a click.
function fitPopup(win,root){
  const box=root.getBoundingClientRect()
  if(box.bottom>win.innerHeight)root.style.top=Math.max(0,win.innerHeight-box.height-6)+'px'
  if(box.right>win.innerWidth)root.style.left=Math.max(0,win.innerWidth-box.width-6)+'px'
}
function revealNativeSort(win){
  const root=win?.siyuan?.menus?.menu?.element
  if(!root||root.classList.contains('fn__none'))return false
  const sort=root.querySelector(':scope > .b3-menu__items > button[data-id="sort"]')
  const sub=sort?.querySelector(':scope > .b3-menu__submenu')
  if(!sub)return false
  const choices=sub.querySelector(':scope > .b3-menu__items')
  if(!choices)return false
  const nodes=[...choices.children]
  const buttons=nodes.filter(n=>n.matches('button[data-id]')&&!n.dataset.id.startsWith('separator'))
  if(!buttons.length)return false
  for(const node of buttons)node.dataset.twoNavNativeSort='1'
  sort.parentElement.replaceChildren(...nodes)
  fitPopup(win,root)
  return true
}
const navigatorMenuLabel='Two Navigator',navigatorSymbol='iconTwoNavigator'
function promoteNavigator(win,kind,count=1){
  const root=win?.siyuan?.menus?.menu?.element
  const list=root?.querySelector(':scope > .b3-menu__items')
  if(!list?.children)return
  if(kind!=='note'){
    list.querySelectorAll(':scope > [data-id="pinDoc"],:scope > [data-id="unpinDoc"]').forEach(n=>n.remove())
  }
  if(count!==1||!['book','note','folder'].includes(kind))return
  const label=node=>node.querySelector(':scope > .b3-menu__label')?.textContent.trim()
  const owners=[...list.querySelectorAll('button')].filter(node=>{
    if(label(node)!==navigatorMenuLabel)return false
    const use=node.querySelector(':scope > svg use')
    const ref=use?.getAttributeNS?.('http://www.w3.org/1999/xlink','href')||use?.getAttribute?.('href')
    return ref==='#'+navigatorSymbol
  })
  if(owners.length!==1)return
  const owner=owners[0]
  const nested=owner.querySelector(':scope > .b3-menu__submenu > .b3-menu__items')
  if(!nested||!owner.parentElement||!list.ownerDocument)return
  const nodes=[...nested.children]
  const names=nodes.map(label)
  const createLabel=rowCreationLabel(kind)
  const allowed=kind==='book'?[createLabel,'外观设置']:
    [createLabel,kind==='note'?'显示在目录栏':'显示在笔记栏','外观设置','添加到快捷方式','从快捷方式移除']
  if(!names.includes(createLabel)||!names.includes('外观设置')||
     names.some(n=>!allowed.includes(n))||new Set(names).size!==names.length||
     names.includes('添加到快捷方式')&&names.includes('从快捷方式移除'))return
  const separator=list.ownerDocument.createElement('div')
  separator.className='b3-menu__separator'
  separator.setAttribute('role','separator')
  for(const node of nodes)node.classList.add('two-nav-command')
  list.prepend(...nodes,separator)
  const group=owner.parentElement
  owner.remove()
  if(!group.children.length){
    const wrapper=group.closest('button[data-id="plugin"]')
    if(wrapper?.previousElementSibling?.dataset.id==='separator_pluginTop')wrapper.previousElementSibling.remove()
    wrapper?.remove()
  }
  fitPopup(win,root)
}

// Called by SiYuan for both its own tree and menus opened through the API.
function addNavigatorMenu(detail,commands,kindFor,appearance,current,resolveTarget,snapshots){
  if(!detail?.menu||!Array.isArray(detail.items)||!detail.items.length)return
  const {items,type}=detail
  const book=items[0].notebookId
  const isBook=type==='notebook'
  let ids
  if(isBook){
    if(items.length!==1||!book)return
    ids=[book]
  }else{
    // A notebook's own root document shares its ID. Treating it as an
    // ordinary document could target the notebook instead.
    if(!['doc','docs'].includes(type)||items.some(i=>!i.id||!i.notebookId||i.id===i.notebookId||i.path==='/'))return
    ids=items.map(i=>i.id)
  }
  const scope=items.every(i=>i.notebookId===book)?book:undefined
  const kind=isBook?'book':kindFor?.(items)??null
  const edit=appearance?.(items)
  const own=edit&&ids.length===1
  const expected=isBook?undefined:items.map(({id,notebookId,path})=>({id,notebookId,path}))
  if(snapshots&&expected){
    if(expected.length!==snapshots.length)return
    for(const [i,item] of expected.entries()){
      const r=snapshots[i]
      if(!r||r.id!==item.id||r.book!==item.notebookId||r.path!==item.path)return
      Object.assign(item,{title:r.title,placement:r.placement,depthLimit:r.depthLimit})
    }
  }
  // Native-only selection: no dock snapshot exists. Resolve just the IDs in
  // the event on first opening this group, then keep these values until click.
  if(!kind&&expected&&resolveTarget){
    detail.menu.addItem({label:navigatorMenuLabel,icon:navigatorSymbol,loadSubmenu:async()=>{
      try{
        const resolved=[]
        for(let i=0;i<expected.length;i+=4){
          const batch=expected.slice(i,i+4)
          const actual=await Promise.all(batch.map(item=>resolveTarget(item)))
          for(const [j,entry] of batch.entries())resolved.push({...entry,...actual[j]})
        }
        const from=resolved.every(r=>r.kind===resolved[0].kind)?resolved[0].kind:null
        return commands(ids,scope,from,{expected:resolved}).map(item=>
          item.key==='new-note'?{...item,label:'新建子文档'}:item)
      }catch{return [{type:'readonly',label:'未能核对文档，请刷新后重选'}]}
    }})
    return
  }
  const source=commands(ids,scope,kind,{parent:own?edit.parent:undefined,openCreated:own?edit.openCreated:undefined,expected})
  const submenu=[]
  if(own){
    // Keep sibling creation and third-party entries untouched.
    for(const key of ['new-note','new-folder','mark','unmark']){
      const item=source.find(v=>v.key===key)
      if(item)submenu.push({...item})
    }
    submenu.push({label:'外观设置',icon:'iconSettings',click:edit})
    if(!isBook&&edit.shortcut)submenu.push(edit.shortcut)
    if(edit.current)for(const item of submenu){
      const handler=item.click
      let used=false
      item.click=()=>{
        if(used||!edit.current())return
        used=true
        return handler()
      }
    }
  }else for(const item of source){
    submenu.push(!isBook&&item.label==='新建文档'?{...item,label:'新建子文档'}:item)
  }
  if(current&&!own)for(const item of submenu){
    const handler=item.click
    item.click=()=>{if(current())return handler()}
  }
  if(submenu.length)detail.menu.addItem({label:navigatorMenuLabel,icon:navigatorSymbol,submenu})
}
// The native document batch dialog is created asynchronously after a
// reference check. Observe its own confirmation. Do not replace the command,
// intercept fetch, infer consent from opening the menu or submit any request.
const claimedRemovalDialogs=new WeakSet()
function watchRemovalConfirmation(rows,confirmed,cancel,signal,doc=document,lang=window.siyuan.languages){
  const count=new Set(rows.map(row=>row.path)).size
  const prompt=lang.confirmRemoveAll?.replace('${count}',String(count))
  // Reference checking happens before a dialog exists. Pointer or keyboard
  // activity elsewhere does not cancel that native asynchronous operation.
  const checking=doc.defaultView?.siyuan?.config?.editor?.checkBlockRef!==false
  const handle={panel:null,preparing:()=>checking&&!handle.panel}
  function focus(event){
    const button=event.target
    if(handle.panel||button.id!=='confirmDialogConfirmBtn')return
    const dialog=button.closest('.b3-dialog')
    const title=dialog?.querySelector('.b3-dialog__header')?.textContent.trim()
    const text=dialog?.querySelector('.b3-dialog__content')?.textContent.trim()
    if(!dialog||claimedRemovalDialogs.has(dialog)||!prompt||!button.classList.contains('b3-button--remove')||
       title!==lang.deleteOpConfirm||!text?.startsWith(prompt))return
    // SiYuan binds the handler to the dialog root before focusing this button.
    // Native keyboard activation also dispatches a click with detail "Enter".
    claimedRemovalDialogs.add(dialog)
    const panel=handle.panel=dialog.parentElement
    panel.addEventListener('click',event=>{
      if(event.detail==='Escape'||event.target.closest?.('#cancelDialogConfirmBtn,.b3-dialog__scrim'))return cancel()
      if(event.detail==='Enter'||button.contains(event.target))confirmed()
    },{signal})
  }
  doc.addEventListener('focusin',focus,{signal,capture:true})
  doc.addEventListener('pointerdown',event=>{
    if(!handle.preparing()&&!handle.panel?.contains(event.target))cancel()
  },{signal,capture:true})
  return handle
}
module.exports={watchRemovalConfirmation,navigatorMenuLabel,navigatorSymbol,guardMenuNodes,treeMenuItems,showTreeMenu,addNavigatorMenu,promoteNavigator}
