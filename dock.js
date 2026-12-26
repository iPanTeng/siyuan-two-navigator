const {createClient}=require('./storage-client')
const {iconSettings}=require('./native-display')
const {createWelcome,bindWelcomeOpen}=require('./welcome')
const dockType='TwoNavigatorDock'
const {notebookAction}=require('./notebook')
const {workspaceChoices}=require('./choices')
const {createPlacementStore,placementActions}=require('./placement-store')
const {createHost,readNavigation,readRecovery,latestReads,serialOpener,metadataSorts,removalAudit,bindChanges,bindLocator}=require('./host')
const {bindMoveCommands}=require('./hotkeys')
const {escapeNavMessage,folderUI}=require('./folder-ui')
const {layoutScope,createPreferences}=require('./preferences')
const {createMoveService,createSortQueue}=require('./moves')
const {createMoveHistory,createHierarchyWriter}=require('./hierarchy-service')
const {createShortcutStore}=require('./shortcuts')
const {describeTarget,createFolderService,instantMarker}=require('./folders')
const {appearanceStore}=require('./appearance')
const {mount}=require('./view')
const {watchRemovalConfirmation,treeMenuItems,showTreeMenu,navigatorMenuLabel,navigatorSymbol,addNavigatorMenu}=require('./native-menu')
const {nativeActions,createNativeLocate}=require('./native-actions')
const {getModelByDockType,getAllModels,getAllEditor,getAllTabs,openEmoji,Plugin,Menu,Dialog,Constants,fetchSyncPost,openTab,openDocTreeMenu,showMessage,getActiveEditor,confirm:nativeConfirm}=require('siyuan')

async function request(url,body){
  const response=await fetchSyncPost(url,body,undefined,false)
  if(response?.code!==0){
    const error=new Error('思源请求失败 '+url+' ('+(response?.code??'无响应')+')')
    if(url==='/api/filetree/getPathByID'&&response?.code===-1&&response.msg==='tree not found')error.missingTree=true
    throw error
  }
  return response.data
}

// Share SiYuan's setting. Never submit a snapshot of the rest of fileTree.

function setupFolderActions(plugin,scope){
  let active=true,delayed,organizing=false
  const pendingViews=new Set()
  const listeners=new Set(),sortListeners=new Set(),shortcuts=createShortcutStore(scope,undefined,plugin.store,m=>showMessage(m,4000))
  let menuEpoch=0
  const token=plugin.store.token
  const editable=origin=>active&&plugin.store.editable(origin)
  let native
  const notebook=notebookAction({Dialog,request,token,maxTitle:Constants?.SIZE_TITLE,
    canWrite:origin=>!organizing&&!native?.busy()&&editable(origin)&&orderReady()&&!marker.busy()&&!ui.occupied()&&!look.occupied(),
    refresh:books=>{bindWorkspace(books);refreshAfterWrite()},notify:text=>showMessage(text,4200)})
  const canWrite=origin=>editable(origin)&&!notebook.occupied()&&!organizing&&!native?.busy()
  const layout=plugin.placements
  const history=createMoveHistory()
  const host=createHost(request,null,history,undefined,bindWorkspace,layout)
  const actions=placementActions(layout,host.readTree,request,origin=>editable(origin)&&!notebook.occupied())
  const service=createFolderService({request,canWrite,token,layout,actions,load:host.readTree,newId:()=>window.Lute.NewNodeID()})
  const relocate=createHierarchyWriter({request,history,readMoveScope:host.readMoveScope})
  const writer=createMoveService({request,canWrite,token,relocate,readSortScope:host.readSortScope,checkTargets:host.checkTargets})
  const moves=createSortQueue({
    commit:writer.commit,canWrite,token,
    paint(rows,status,previous,change){
      for(const fn of sortListeners){
        try{fn(rows,status,previous,change)}
        catch(error){
          console.warn('[siyuan-two-navigator] 排序显示失败',error)
          showMessage('导航显示异常，请刷新核对顺序。',4500,'error')
        }
      }
    },
    onNotice:message=>showMessage(escapeNavMessage(message),4000),
    onError:(...args)=>ui.moveError(...args)
  })
  const painters=new Set()
  function refreshAfterWrite(id,kind,confirmedIds=[]){
    if(!active)return
    for(const fn of listeners)fn(id,kind,confirmedIds)
    // Neither verified operation needs a delayed tree read. Do not cancel
    // one that belongs to an earlier creation.
    if(confirmedIds.length||kind==='pins')return
    clearTimeout(delayed)
    delayed=setTimeout(()=>listeners.forEach(fn=>fn()),1600)
  }
  function orderReady(){
    const state=moves.status()
    return !state.pending&&!state.blocked&&!pendingViews.size
  }
  const marker=instantMarker({
    service,db:plugin.store,allow:origin=>canWrite(origin)&&orderReady()&&!ui.occupied()&&!look.occupied(),
    notify:(message,ms=4000)=>showMessage(escapeNavMessage(message),ms)
  })
  const available=origin=>canWrite(origin)&&!marker.busy()
  const ui=folderUI({
    service,moves,nativeConfirm,choices:plugin.prefs.choices,token,canWrite:origin=>available(origin)&&!look.occupied(),load:host.readTree,
    notify:message=>showMessage(escapeNavMessage(message),4000),
    refresh:refreshAfterWrite
  })
  const look=appearanceStore(scope,plugin,origin=>available(origin)&&orderReady()&&!ui.occupied(),external=>{
    if(!active)return
    painters.forEach(fn=>fn(external))
    if(!external)refreshAfterWrite()
  },request)
  native=nativeActions({editors:getAllEditor,tabs:getAllTabs,children:host.readChildren,confirm:ui.confirmMove,
    model:getModelByDockType,models:getAllModels,emoji:openEmoji,request,token,
    ready:origin=>!organizing&&editable(origin)&&!notebook.occupied()&&!marker.busy()&&orderReady()&&!ui.occupied()&&!look.occupied(),
    notify:msg=>{if(active)showMessage(escapeNavMessage(msg),4000)},refresh:refreshAfterWrite,
    refreshPins:()=>refreshAfterWrite(undefined,'pins'),create:notebook.open})
  // A browser may start with no workspace path and no notebooks, even
  // closed ones. Bind once, to the same full list used on the next start.
  function bindWorkspace(books){
    if(!active||scope||!Array.isArray(books))return
    const next=layoutScope('',books)
    if(!next)return
    scope=next
    plugin.prefs.bindWorkspace(next)
    look.bindWorkspace(next)
    shortcuts.bindWorkspace(next)
  }
  const removals=removalAudit(plugin.eventBus,request,text=>{
    if(!active)return
    showMessage(escapeNavMessage(text),6500,'error')
    refreshAfterWrite()
  },watchRemovalConfirmation,()=>refreshAfterWrite())
  const showNative=showTreeMenu(openDocTreeMenu,message=>showMessage(message,3500),window)
  function nativeMenu({detail}){
    removals.cancelWaiting()
    ++menuEpoch
    const own=showNative.observe(detail)
    if(available()&&!ui.occupied()&&!look.occupied())addNavigatorMenu(detail,ui.commands,
      own?showNative.kindFor:null,own?showNative.appearance:null,own?showNative.commandGuard(detail.items):null,own?null:service.menuPlacement,
      own?showNative.targetsFor(detail.items):null)
  }
  function treeMenu(ids,find,x,y,kind,sort=false,stillSelected=()=>true,openCreated){
    if(sort&&!canWrite()){if(active)showMessage('只读模式下不能更改思源排序');return}
    if(!active)return
    if(marker.busy()||ui.occupied()||look.occupied()){showMessage('请先完成当前操作');return}
    const state=moves.status()
    if(state.pending||state.blocked){
      showMessage(state.pending?'正在保存排序，请稍后打开菜单。':'请先刷新文档树并核对顺序。',3500)
      return
    }
    const items=treeMenuItems(ids,find,kind==='rootDoc')
    if(!items||kind==='rootDoc')return showNative(items,x,y,kind,sort)
    const targets=ids.map(id=>describeTarget(id,find))
    const expected=menuEpoch+1,origin=token()
    function current(){
      if(menuEpoch!==expected||!active||marker.busy()||!orderReady()||ui.occupied()||look.occupied()||!stillSelected())return false
      return targets.every(row=>{
        const now=describeTarget(row.id,find)
        return now&&row.book===now.book&&row.path===now.path&&row.title===now.title&&row.kind===now.kind&&now.placement===row.placement&&now.depthLimit===row.depthLimit
      })
    }
    const valid=()=>available(origin)&&current()
    const deletion={targets,valid,current:sort?valid:current,onSort:plugin.prefs.followNative,paths:targets.map(row=>row.path),begin:()=>removals.begin(targets)}
    if(sort)return showNative(items,x,y,kind,true,null,deletion)
    if(items.length!==1||!kind)return showNative(items,x,y,kind,sort,null,deletion)
    const [target]=targets
    const edit=()=>look.open(target)
    edit.parent=target
    edit.openCreated=openCreated
    edit.current=()=>{
      if(valid())return true
      if(active)showMessage('条目或状态已变化，请刷新后重选。')
      return false
    }
    if(target.kind!=='book'){
      const remove=shortcuts.has(target.id)
      edit.shortcut={label:remove?'从快捷方式移除':'添加到快捷方式',icon:'iconStar',click(){
        try{if(remove)shortcuts.remove(target.id);else shortcuts.add(target.id)}
        catch(error){showMessage(escapeNavMessage(error.message),4000,'error')}
      }}
    }
    return showNative(items,x,y,kind,sort,edit,deletion)
  }
  function popupMenu(items,x,y,accent=false){
    if(!active)return
    const menu=new Menu('two-nav-folders')
    items.forEach(item=>menu.addItem(item))
    menu.open({x,y})
    if(accent)menu.element?.querySelectorAll?.('.b3-menu__item').forEach(n=>n.classList.add('two-nav-command'))
  }
  function layoutChanged(group,value,external){
    if(!active||group!=='placements'||!external)return
    ++menuEpoch
    for(const fn of listeners)fn()
  }
  plugin.store.listeners.add(layoutChanged)
  plugin.prefs.organize={
    capture(){
      return {origin:token(),base:layout.snapshot()}
    },
    async apply(limit,{origin,base},live){
      if(!live()||!available(origin)||!orderReady()||ui.occupied()||look.occupied())
        throw Error('当前只读或忙碌，请稍后再整理')
      organizing=true
      ++menuEpoch
      moves.invalidate()
      try{return await actions.arrange(limit,base,origin,live)}
      finally{organizing=false;refreshAfterWrite()}
    }
  }
  plugin.eventBus.on('open-menu-doctree',nativeMenu)
  return {
    treeMenu:typeof openDocTreeMenu==='function'?treeMenu:null,
    bindWorkspace,pendingViews,shortcuts,isMarked:marker.isMarked,markOne:marker.markOne,look,painters,commands:ui.commands,move:ui.move,undo:ui.undo,listeners,sortListeners,moves,
    modeMenu:popupMenu,native,
    notebookMenu(x,y){
      if(!available()||!orderReady()||ui.occupied()||look.occupied()){
        showMessage('当前只读或正在处理其他操作，无法新建笔记本。')
        return
      }
      if(native.panel(x,y))return
      popupMenu([{icon:'iconNewNoteBook',label:'新建笔记本',click:notebook.open}],x,y)
    },
    menu(items,x,y){
      if(!available()){showMessage('当前只读或正在保存');return}
      popupMenu(items,x,y,true)
    },
    dispose(){
      active=false
      plugin.store.listeners.delete(layoutChanged)
      notebook.dispose()
      look.dispose()
      painters.clear()
      removals.dispose()
      showNative.dispose()
      clearTimeout(delayed)
      moves.dispose()
      sortListeners.clear()
      listeners.clear()
      plugin.eventBus.off('open-menu-doctree',nativeMenu)
      ui.dispose()
    }
  }
}

function attachDock(plugin,element){
  const root=document.createElement('div')
  root.className='two-nav-panel live'
  root.setAttribute('aria-label','Two Navigator')
  element.replaceChildren(root)
  // Each queued open carries either SiYuan's new-document actions or a one-off tab gesture.
  const host=createHost(request,(id,action)=>openTab({
    app:plugin.app,doc:Array.isArray(action)?{id,action}:{id},
    ...(action==='keep'?{removeCurrentTab:false}:
      action==='right'||action==='bottom'?{position:action}:{})
  }),null,undefined,plugin.folderActions.bindWorkspace,plugin.placements)
  const opener=serialOpener(host.openDocument,()=>{
    showMessage('打开文档失败，请刷新目录后重试。',4500,'error')
  })
  let pending
  const folders=plugin.folderActions
  let view,lastRows,disposed=false,dirty=true,visible=false,running=false,force=false
  const locator=bindLocator(plugin.eventBus,{
    focusRoot:element.ownerDocument,
    editor:getActiveEditor,
    ready:()=>visible&&!!view&&!disposed,
    enabled:()=>!folders.moves.status().pending,
    followOpenedFile:()=>plugin.prefs.options.auto,
    reveal(id,auto){
      if(!view?.reveal(id,auto))return false
      pending=null
      return true
    },
    notify:message=>showMessage(message,3500)
  })
  function startup(message,retry=false){
    const panel=document.createElement('div')
    panel.className='startup'
    panel.textContent=message
    if(retry){
      const button=document.createElement('button')
      button.textContent='重新加载'
      button.onclick=refresh
      panel.append(button)
    }
    root.replaceChildren(panel)
  }
  function revealPending(rows){
    if(!pending||!view)return
    if(Date.now()>=pending.expires){pending=null;return}
    if(rows.some(r=>r.id===pending.id&&r.kind===pending.kind)){
      view.reveal(pending.id,false,false,'created')
      pending=null
    }
  }
  // The host can change default icons without changing a single tree row.
  // Check the four scalar inputs only. No storage requests or sort invalidation.
  const displayKey=()=>JSON.stringify([iconSettings(window.siyuan),folders.native.config().fixedPinnedDocs,
    folders.native.config().showLockedNotebooks])
  let iconKey=displayKey(),iconTimer
  function syncIcons(){
    clearTimeout(iconTimer)
    if(disposed||!visible||!view)return
    const next=displayKey()
    if(next===iconKey)return
    if(folders.moves.status().pending||view.engaged?.()){
      iconTimer=setTimeout(syncIcons,350)
      return
    }
    iconKey=next
    view.repaint()
  }
  // Reuse the host-icon repaint guard for storage changes from other windows.
  // Do not interrupt a gesture or reload the document tree for a colour change.
  function paintAppearance(external){
    if(!external)return view.repaint()
    if(!disposed&&view)view.paintLooks(external)
  }
  function scheduleIcons(){
    clearTimeout(iconTimer)
    iconTimer=setTimeout(syncIcons,600)
  }
  function hostChange(e){
    if(['setLocalStorageVal','setLocalStorageVals','setConf','reloadFiletree'].includes(e.detail?.cmd))scheduleIcons()
  }
  const doc=root.ownerDocument
  doc.addEventListener('change',scheduleIcons,true)
  doc.addEventListener('click',scheduleIcons,true)
  plugin.eventBus.on('ws-main',hostChange)
  const dynamicBooks=new Set()
  function render(rows,passiveMove=false){
    if(rows===lastRows)return
    const sameTree=lastRows&&rows.length===lastRows.length&&rows.every((r,i)=>{
      const prev=lastRows[i]
      return r.id===prev.id&&r.parentId===prev.parentId&&r.kind===prev.kind&&r.placement===prev.placement&&r.depthLimit===prev.depthLimit&&r.hasSubDocs===prev.hasSubDocs&&r.title===prev.title&&r.sortMode===prev.sortMode
    })
    if(sameTree&&rows.every((r,i)=>r.icon===lastRows[i].icon)){revealPending(rows);return}
    // Host rows are emitted in notebook preorder. A reference edit may
    // affect a different sibling group in the same notebook.
    if(!sameTree){
      dynamicBooks.clear()
      let book
      for(const row of rows){
        if(row.kind==='book')book=row.id
        else if(metadataSorts.has(row.sortMode))dynamicBooks.add(book)
      }
    }
    if(!view){
      const currentBook=getActiveEditor?.()?.protyle?.notebookId
      view=mount(root,rows,{live:true,native:folders.native,currentBook,shortcuts:folders.shortcuts,style:folders.look.style,iconSource:folders.look.iconSource,iconColors:folders.look.iconColors,isMarked:folders.isMarked,markOne:folders.markOne,notify:message=>showMessage(escapeNavMessage(message),4000),commands:folders.commands,treeMenu:folders.treeMenu,menu:folders.menu,modeMenu:folders.modeMenu,notebookMenu:folders.notebookMenu,move:folders.move,undo:folders.undo,waitingForTree:()=>awaitingTree,
        parentTitleMode:()=>window.siyuan.config.fileTree?.parentDocTitleClickMode??0,
        prefs:plugin.prefs,autoChanged:locator.reset,locate:locator.manual,resumeLocation:locator.sync,restored:locator.restored,
        openCreated(id){
          if(!disposed&&root.isConnected)opener.open(id,undefined,[Constants.CB_GET_CONTEXT,Constants.CB_GET_OPENNEW])
        },
        open(id,afterOpen,mode){pending=null;locator.keepSelection(opener.cancelPending());opener.open(id,afterOpen,mode)},
        activeDocument:()=>getActiveEditor(false)?.protyle?.block?.rootID,
        cancelPending(){pending=null;locator.keepSelection(opener.cancelPending())},refresh,refreshPins})
      folders.painters.add(paintAppearance)
      view.sortStatus(folders.moves.status())
      plugin.welcomeOpen?.schedule()
    }else{
      if(!sameTree)folders.moves.invalidate(rows)
      view.update(rows,sameTree,passiveMove)
    }
    lastRows=rows
    revealPending(rows)
  }
  // Pins are a separate view, never part of the reorder snapshot. A pin
  // refresh must not clear a selection or invalidate a pending drag/undo.
  const pinReads=latestReads(items=>view?.pins(items),error=>{
    console.warn('[siyuan-two-navigator] 置顶读取失败',error.message)
    view?.pins(null)
  })
  function refreshPins(verified=false){
    if(!visible||!view||disposed)return
    unbind.readingPins(verified===true)
    if(verified!==true)return pinReads.run(host.readPins)
    // A pinned notebook root is valid without a corresponding document row.
    // A missing ordinary row can mean a concurrent structure change.
    pinReads.run(async signal=>{
      try{
        const items=await host.readPins(signal)
        if(!signal.aborted&&items.some(p=>!p.rootDoc&&!view.find(p.id)))refresh()
        return items
      }catch(error){
        if(!signal.aborted)refresh()
        throw error
      }
    })
  }
  // Each dock may refresh after another dock has already released the shared
  // write block. Keep the local view passive until its own read completes.
  let passiveRefresh=false,finishing,awaitingTree=false
  const showStatus=()=>view?.sortStatus(awaitingTree?
    {pending:finishing?1:0,hierarchy:true,blocked:!finishing,undo:''}:folders.moves.status())
  const prepare=(rows,signal)=>{signal.throwIfAborted();return plugin.placements.project(rows.map(r=>({...r})))}
  const reads=latestReads(({rows,ticket,verified,change,focus,revision})=>{
    if(ticket&&!folders.moves.sameFailure(ticket))return
    if(rows===lastRows)return
    const own=change&&change.root===root&&visible&&revision===view?.navigationRevision()
    const restoreFocus=own&&focus===root.ownerDocument.activeElement&&root.contains(focus)
    render(rows,change?!own:passiveRefresh||!!ticket)
    view?.drawClosed?.()
    awaitingTree=false
    showStatus()
    if(own)view?.followMove(change.plan,restoreFocus)
    passiveRefresh=false
    refreshPins()
    if(ticket){
      if(verified)folders.moves.recover(ticket,root)
      else if(ticket===folders.moves.recoveryTicket())showMessage('目录已刷新，移动结果仍待核对。请在思源文档树查看原位置与目标位置。',4500,'error')
    }
    if(!change)locator.sync()
  },error=>{
    console.warn('[siyuan-two-navigator]',error.message)
    if(!view)startup('未能读取完整文档树。'+error.message,true)
    else showMessage('刷新失败，暂时保留上一次的目录。请点击侧栏底部刷新。',4500,'error')
  })
  async function refresh(indexOnly=false){
    if(disposed)return
    syncIcons()
    if(indexOnly!==true){
      if(!plugin.store.ok('placements')||!plugin.store.ok('folder-marks')||!plugin.store.ok('settings')||!plugin.store.ok('settings-extra'))plugin.store.schedule()
      force=true
      // A change during readback invalidates even an already-read proof
      // awaiting folder attribute checks. Retain the block for the next read.
      if(running&&folders.moves.recoveryTicket())reads.cancel()
    }
    dirty=true
    if(!visible||running||finishing||folders.moves.status().pending)return
    running=true
    root.setAttribute('aria-busy','true')
    try{
      do{
        dirty=false
        const full=force
        force=false
        await reads.run(async signal=>{
          const ticket=folders.moves.beginRecovery()
          if(ticket){
            const {rows,verified}=await readRecovery(host,ticket,signal)
            return {ticket,verified,rows:await prepare(rows,signal)}
          }
          const rows=await readNavigation(host,lastRows,full||awaitingTree,false,signal)
          return {rows:rows===lastRows?rows:await prepare(rows,signal)}
        })
      }while(dirty&&visible&&!disposed&&!finishing&&!folders.moves.status().pending)
    }finally{
      running=false
      if(!disposed)root.removeAttribute('aria-busy')
    }
  }
  startup('正在读取思源文档树…')
  function afterWrite(id,kind,confirmedIds=[]){
    if(kind==='pins'&&visible&&view&&lastRows&&!folders.moves.recoveryTicket())return refreshPins(true)
    const instant=confirmedIds.length>0
    if(instant||id)reads.cancel()
    if(instant&&id&&lastRows){
      const updated=plugin.placements.project(lastRows.map(r=>({...r})))
      render(updated)
    }
    if(id){
      locator.keepSelection(opener.cancelPending())
      pending={id,kind,expires:Date.now()+5000}
      if(instant&&lastRows)revealPending(lastRows)
    }
    refresh()
  }
  folders.listeners.add(afterWrite)
  function marksChanged(group){
    if(group==='folder-marks'&&!disposed)view?.paintMarks()
  }
  plugin.store.listeners.add(marksChanged)
  function sorted(rows,status,previous,change){
    if(disposed)return
    if(change?.phase==='recovered'&&change.root!==root){
      reads.cancel()
      dirty=force=passiveRefresh=true
    }
    if(change?.phase==='start'){
      reads.cancel()
      pinReads.cancel()
      if(running)dirty=force=true
      pending=null
      locator.keepSelection(opener.cancelPending())
    }
    if(change?.phase==='stop'){
      if(change.refresh)dirty=force=true
      if(dirty)passiveRefresh=true
      locator.keepSelection(opener.cancelPending())
      refreshPins()
    }
    if(change?.phase==='done'){
      reads.cancel()
      pinReads.cancel()
      pending=null
      locator.keepSelection(opener.cancelPending())
      passiveRefresh=false
      // Do not let a passive refresh replace the pending move follow-up.
      // Keep gestures paused until the new rows have actually been displayed.
      const focus=root.ownerDocument.activeElement,revision=view?.navigationRevision()
      awaitingTree=true
      folders.pendingViews.add(root)
      finishing=change
      reads.run(async signal=>({rows:await prepare(rows,signal),change,focus,revision})).finally(()=>{
        if(finishing!==change)return
        folders.pendingViews.delete(root)
        finishing=null
        if(!disposed)showStatus()
        if(!disposed&&dirty&&!running)refresh()
      })
    }else if(rows){
      // An old response must not replace a newer drop, even across two batches.
      reads.cancel()
      if(running||!view||status.blocked)dirty=force=true
      if(view&&lastRows!==rows){
        // The initiating dock and any already synchronised peers can just
        // move nodes. A second dock may have had a different snapshot.
        if(lastRows===previous)view.reorder(rows)
        else{view.update(rows,false,passiveRefresh);dirty=force=true}
        lastRows=rows
      }
    }
    showStatus()
    if(!status.pending&&dirty)refresh()
    else if(!status.pending&&!change)locator.sync()
  }
  folders.sortListeners.add(sorted)
  const unbind=bindChanges(plugin.eventBus,refresh,folders.moves.covers,{
    refreshPins,pinSocket:folders.native.pinSocket,doc:root.ownerDocument,menu:()=>window.siyuan.menus?.menu?.element,
    find:id=>view?.find(id),dynamicBook:id=>dynamicBooks.has(id),followNative:plugin.prefs.followNative
  })
  const observer=new ResizeObserver(()=>{
    const showing=root.clientWidth>0&&root.clientHeight>0
    if(showing!==visible){
      visible=showing
      if(visible){locator.sync();refresh()}
      else{plugin.welcomeOpen?.cancel();reads.cancel();pinReads.cancel();dirty=force=true}
    }
  })
  observer.observe(root)
  const destroy=()=>{
    plugin.welcomeOpen?.cancel()
    disposed=true
    clearTimeout(iconTimer)
    doc.removeEventListener('change',scheduleIcons,true)
    doc.removeEventListener('click',scheduleIcons,true)
    plugin.eventBus.off('ws-main',hostChange)
    locator.dispose()
    reads.stop()
    pinReads.stop()
    opener.stop()
    unbind()
    folders.pendingViews.delete(root)
    folders.listeners.delete(afterWrite)
    plugin.store.listeners.delete(marksChanged)
    folders.sortListeners.delete(sorted)
    observer.disconnect()
    folders.painters.delete(paintAppearance)
    view?.()
    root.remove()
  }
  destroy.keyTarget=e=>visible&&!disposed&&folders.moves.status().pending===0?view?.keyTarget(e):null
  destroy.isVisible=()=>!disposed&&root.isConnected&&root.clientWidth>0&&root.clientHeight>0&&
    (root.checkVisibility?.({visibilityProperty:true,opacityProperty:true})??true)
  destroy.isReady=()=>!!view
  return destroy
}

module.exports=class SiYuanNavigator extends Plugin{
  openSetting(){this.prefs?.open()}
  onDataChanged(){this.store?.schedule()}
  async onload(){
    let scope=layoutScope(window.siyuan.config.system.workspaceDir)
    if(!scope){
      try{scope=layoutScope('',(await request('/api/notebook/lsNotebooks',{})).notebooks)}
      catch{scope=layoutScope('',window.siyuan.notebooks)}
      if(this.stopped)return
    }
    const warn=message=>{if(!this.stopped)showMessage(message,4000)}
    const db=this.store=createClient(this,'0.1.36',warn)
    const groups=['placements','folder-marks','notebook-colors','document-colors','recent','settings','settings-extra','shortcuts','tree','width','scroll','tutorial']
    const choices=workspaceChoices(window.siyuan,request,'siyuan-two-navigator',2,warn)
    await Promise.all([choices.load(),db.readAll(groups)])
    if(this.stopped){choices.dispose();return}
    choices.acceptDepth(db.get('settings').depth)
    this.placements=createPlacementStore(db,request,message=>warn(escapeNavMessage(message)))
    this.prefs=createPreferences(scope,undefined,warn,false,choices,db,createNativeLocate(request,db))
    const armWelcome=()=>{
      this.welcomeOpen?.dispose()
      this.welcomeOpen=this.welcome.wanted()
        ?bindWelcomeOpen(window,this.name+dockType,this.panels,this.welcome.show):null
    }
    this.welcome=createWelcome(document,choices,this.name,db,armWelcome,warn)
    this.prefs.onReplaySaved=box=>!this.stopped&&this.welcome.wanted()&&this.welcomeOpen?.replayVisible(box)
    const owner=this
    this.panels=new Map()
    this.folderActions=setupFolderActions(this,scope)
    this.unbindMoveKeys=bindMoveCommands(this,window,()=>window.siyuan.config.keymap,
      message=>showMessage(escapeNavMessage(message),4000))
    this.addIcons('<symbol id="iconTwoNavigator" viewBox="0 0 32 32"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" d="M26 24V3H9a4 4 0 0 0-4 4v18a4 4 0 0 0 4 4h18M5 27a4 4 0 0 1 4-3h17M10 3v21M15 19V9l7 10V9"/></symbol>')
    this.addDock({
      type:dockType,
      config:{position:'LeftTop',size:{width:540,height:0},icon:navigatorSymbol,title:navigatorMenuLabel,show:false},
      data:{},
      init(){
        if(!owner.panels)return
        owner.panels.get(this.element)?.()
        owner.panels.set(this.element,attachDock(owner,this.element))
      },
      destroy(){
        owner.panels?.get(this.element)?.()
        owner.panels?.delete(this.element)
      }
    })
    armWelcome()
  }
  onunload(){
    this.stopped=true
    this.store?.close()
    this.welcomeOpen?.dispose()
    this.welcome?.dispose()
    this.unbindMoveKeys?.()
    this.folderActions?.dispose()
    this.panels?.forEach(dispose=>dispose())
    this.prefs?.dispose()
    this.panels=null
  }
}
