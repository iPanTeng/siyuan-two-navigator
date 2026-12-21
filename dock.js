const kit=require('./navigator-store')
const {id,native,validate,attachSettings}=require('./workspace-settings')
const {iconSettings}=require('./native-display')
const {createWelcome,bindWelcomeOpen}=require('./welcome')
const dockType='TwoNavigatorDock'
const {notebookAction}=require('./notebook')
const {workspaceChoices}=require('./choices')
const {projectPlacement}=require('./document-tree')
const {createHost,readNavigation,readRecovery,latestReads,serialOpener,metadataSorts,removalAudit,bindChanges,bindLocator}=require('./host')
const {bindMoveCommands}=require('./hotkeys')
const {escapeNavMessage,folderUI}=require('./folder-ui')
const {layoutScope,createPreferences,optionsFor,layoutFor}=require('./preferences')
const {createMoveService,createSortQueue}=require('./moves')
const {createMoveHistory,createHierarchyWriter}=require('./hierarchy-service')
const {createShortcutStore}=require('./shortcuts')
const {prepareDisplayRows,describeTarget,createFolderService,instantMarker}=require('./folders')
const {appearanceStore}=require('./appearance')
const {mount}=require('./view')
const {watchRemovalConfirmation,treeMenuItems,showTreeMenu,navigatorMenuLabel,navigatorSymbol,addNavigatorMenu}=require('./native-menu')
const {Plugin,Menu,Dialog,Constants,fetchSyncPost,openTab,openDocTreeMenu,showMessage,getActiveEditor,confirm:nativeConfirm}=require('siyuan')

async function request(url,body){
  const response=await fetchSyncPost(url,body,undefined,false)
  if(response?.code!==0){
    const error=new Error('思源请求失败 '+url+' ('+(response?.code??'无响应')+')')
    if(url==='/api/filetree/getPathByID'&&response?.code===-1&&response.msg==='tree not found')error.missingTree=true
    throw error
  }
  return response.data
}

function setupFolderActions(plugin,scope){
  let active=true,delayed
  const pendingViews=new Set()
  const listeners=new Set(),sortListeners=new Set(),shortcuts=createShortcutStore(scope,null,plugin.workspace)
  let menuEpoch=0
  const editable=()=>active&&plugin.workspace.editable()
  const notebook=notebookAction({Dialog,request,maxTitle:Constants?.SIZE_TITLE,
    canWrite:()=>editable()&&orderReady()&&!marker.busy()&&!ui.occupied()&&!look.occupied(),
    refresh:books=>{bindWorkspace(books);refreshAfterWrite()},notify:text=>showMessage(text,4200)})
  const canWrite=()=>editable()&&!notebook.occupied()
  const getDepth=()=>plugin.prefs.choices.depth
  const service=createFolderService({request,canWrite,getDepth,newId:()=>window.Lute.NewNodeID()})
  const history=createMoveHistory()
  const host=createHost(request,null,history,getDepth)
  const relocate=createHierarchyWriter({request,history,readMoveScope:host.readMoveScope})
  const writer=createMoveService({request,canWrite,relocate,readSortScope:host.readSortScope,checkTargets:host.checkTargets})
  const moves=createSortQueue({
    commit:writer.commit,canWrite,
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
  // First paint in a newly opened dock may still see the pre-conversion
  // SQL marker. Remember only which values need a live attribute check.
  const painters=new Set(),confirmedKinds=new Map()
  function refreshAfterWrite(id,kind,confirmedIds=[]){
    if(!active)return
    for(const target of confirmedIds)confirmedKinds.set(target,kind)
    if(id&&kind==='folder')confirmedKinds.set(id,kind)
    for(const fn of listeners)fn(id,kind,confirmedIds)
    clearTimeout(delayed)
    delayed=setTimeout(()=>listeners.forEach(fn=>fn()),1600)
  }
  function orderReady(){
    const state=moves.status()
    return !state.pending&&!state.blocked&&!pendingViews.size
  }
  const marker=instantMarker({
    service,allow:()=>canWrite()&&orderReady()&&!ui.occupied()&&!look.occupied(),
    changed:(id,kind)=>refreshAfterWrite(id,kind,id?[id]:[]),
    notify:(message,ms=4000)=>showMessage(escapeNavMessage(message),ms)
  })
  const available=()=>canWrite()&&!marker.busy()
  const ui=folderUI({
    service,moves,nativeConfirm,choices:plugin.prefs.choices,canWrite:()=>available()&&!look.occupied(),load:host.readTree,
    notify:message=>showMessage(escapeNavMessage(message),4000),
    refresh:refreshAfterWrite
  })
  const look=appearanceStore(scope,plugin,()=>available()&&orderReady()&&!ui.occupied(),external=>{
    if(!active)return
    painters.forEach(fn=>fn(external))
    if(!external)refreshAfterWrite()
  },request)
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
  function treeMenu(ids,find,x,y,kind,sort=false,stillSelected=()=>true){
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
    const expected=menuEpoch+1
    function current(){
      if(menuEpoch!==expected||!active||marker.busy()||!orderReady()||ui.occupied()||look.occupied()||!stillSelected())return false
      return targets.every(row=>{
        const now=describeTarget(row.id,find)
        return now&&row.book===now.book&&row.path===now.path&&row.title===now.title&&row.kind===now.kind&&now.placement===row.placement&&now.depthLimit===row.depthLimit
      })
    }
    const valid=()=>available()&&current()
    const deletion={targets,valid,current:sort?valid:current,onSort:plugin.prefs.followNative,paths:targets.map(row=>row.path),begin:()=>removals.begin(targets)}
    if(sort)return showNative(items,x,y,kind,true,null,deletion)
    if(items.length!==1||!kind)return showNative(items,x,y,kind,sort,null,deletion)
    const [target]=targets
    const edit=()=>look.open(target)
    edit.parent=target
    edit.current=()=>{
      if(valid())return true
      if(active)showMessage('条目或状态已变化，请刷新后重选。')
      return false
    }
    if(target.kind!=='book'){
      const remove=shortcuts.has(target.id),base=shortcuts.version?.()
      edit.shortcut={label:remove?'从快捷方式移除':'添加到快捷方式',icon:'iconStar',async click(){
        try{if(remove)await shortcuts.remove(target.id,base);else await shortcuts.add(target.id,base)}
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
  plugin.prefs.changeDepth=async (value,snapshot)=>{
    if(!active||notebook.occupied()||!orderReady()||marker.busy()||ui.occupied()||look.occupied()){
      showMessage('请完成当前操作或核对文档树后再调整目录层级。')
      return false
    }
    ++menuEpoch
    moves.invalidate()
    if(!await plugin.prefs.choices.set('depth',value,snapshot)||!active)return false
    return true
  }
  const stopDepth=plugin.workspace.subscribe(keys=>{
    if(!active||!keys.has(native[1]))return
    ++menuEpoch
    moves.invalidate()
    for(const fn of listeners)fn(null,null,[],getDepth())
  })
  plugin.eventBus.on('open-menu-doctree',nativeMenu)
  return {
    treeMenu:typeof openDocTreeMenu==='function'?treeMenu:null,
    bindWorkspace,pendingViews,shortcuts,confirmedKinds,markOne:marker.markOne,look,painters,commands:ui.commands,move:ui.move,undo:ui.undo,listeners,sortListeners,moves,
    modeMenu:popupMenu,
    notebookMenu(x,y){
      if(!available()||!orderReady()||ui.occupied()||look.occupied()){
        showMessage('当前只读或正在处理其他操作，无法新建笔记本。')
        return
      }
      popupMenu([{icon:'iconNewNoteBook',label:'新建笔记本',click:notebook.open}],x,y)
    },
    menu(items,x,y){
      if(!available()){showMessage('当前只读或正在保存');return}
      popupMenu(items,x,y,true)
    },
    dispose(){
      active=false
      stopDepth()
      notebook.dispose()
      shortcuts.dispose?.()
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
  const host=createHost(request,id=>openTab({app:plugin.app,doc:{id}}),null,()=>plugin.prefs.choices.depth,plugin.folderActions.bindWorkspace)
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
    enabled:()=>plugin.prefs.options.auto&&!folders.moves.status().pending,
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
  let iconKey=iconSettings(window.siyuan),iconTimer
  function syncIcons(){
    clearTimeout(iconTimer)
    if(disposed||!visible||!view)return
    const next=iconSettings(window.siyuan)
    if(next===iconKey)return
    if(folders.moves.status().pending||view.engaged?.()){
      iconTimer=setTimeout(syncIcons,350)
      return
    }
    iconKey=next
    view.repaint()
  }
  function paintAppearance(change){
    if(disposed||!view)return
    if(change)view.paintLooks(change)
    else view.repaint()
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
      view=mount(root,rows,{live:true,currentBook,shortcuts:folders.shortcuts,style:folders.look.style,
        iconSource:folders.look.iconSource,iconInk:folders.look.iconInk,
        markOne:folders.markOne,notify:message=>showMessage(escapeNavMessage(message),4000),commands:folders.commands,treeMenu:folders.treeMenu,menu:folders.menu,modeMenu:folders.modeMenu,notebookMenu:folders.notebookMenu,move:folders.move,undo:folders.undo,waitingForTree:()=>awaitingTree,
        parentTitleMode:()=>window.siyuan.config.fileTree?.parentDocTitleClickMode??0,
        prefs:plugin.prefs,autoChanged:locator.reset,locate:locator.manual,resumeLocation:locator.sync,restored:locator.restored,
        open(id,afterOpen){pending=null;locator.keepSelection(opener.cancelPending());opener.open(id,afterOpen)},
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
  function refreshPins(){
    if(visible&&view&&!disposed)pinReads.run(host.readPins)
  }
  // Each dock may refresh after another dock has already released the shared
  // write block. Keep the local view passive until its own read completes.
  let passiveRefresh=false,finishing,awaitingTree=false
  const showStatus=()=>view?.sortStatus(awaitingTree?
    {pending:finishing?1:0,hierarchy:true,blocked:!finishing,undo:''}:folders.moves.status())
  const prepare=(rows,signal)=>prepareDisplayRows(rows,view?.find,request,signal,folders.confirmedKinds)
  const reads=latestReads(({rows,ticket,verified,change,focus,revision})=>{
    if(ticket&&!folders.moves.sameFailure(ticket))return
    if(rows===lastRows)return
    const own=change&&change.root===root&&visible&&revision===view?.navigationRevision()
    const restoreFocus=own&&focus===root.ownerDocument.activeElement&&root.contains(focus)
    render(rows,change?!own:passiveRefresh||!!ticket)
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
    if(!view)startup('未能读取完整文档树。',true)
    else showMessage('刷新失败，暂时保留上一次的目录。请点击侧栏底部刷新。',4500,'error')
  })
  async function refresh(indexOnly=false){
    if(disposed)return
    syncIcons()
    if(indexOnly!==true){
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
  function afterWrite(id,kind,confirmedIds=[],depth){
    if(depth!==undefined){
      reads.cancel()
      pending=null
      if(lastRows){
        const selected=view?.currentItem?.()
        render(projectPlacement(lastRows.map(r=>({...r})),depth))
        if(selected&&view?.find(selected))view.reveal(selected,false,false,'depth')
      }
    }
    const instant=confirmedIds.length>0
    if(instant||id)reads.cancel()
    if(instant&&id&&lastRows){
      // Paint the confirmed subset together. Failures and newly created
      // documents must wait for a real tree read. Only the first ID leads.
      const targets=new Set(confirmedIds)
      const updated=lastRows.map(r=>targets.has(r.id)&&r.kind!=='book'?{...r,kind,placement:kind}:r)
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
    refreshPins,doc:root.ownerDocument,menu:()=>window.siyuan.menus?.menu?.element,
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
  async onload(){
    const scope=layoutScope(window.siyuan.config.system.workspaceDir)
    const warn=message=>{if(!this.stopped)showMessage(message,4000)}
    const workspace=this.workspace=kit.createNavigatorStore({id,native,validate,request,bus:this.eventBus,
      appId:()=>window.siyuan.ws?.app?.appId,canWrite:()=>!this.stopped&&kit.writable(window.siyuan),notify:warn})
    try{await workspace.load()}catch{warn('未能读取工作空间设置，请重新打开设置核对。')}
    if(this.stopped)return
    const choices=workspaceChoices(workspace,2,warn)
    const prefs=this.prefs=createPreferences(scope,undefined,warn,false,undefined,choices,workspace)
    attachSettings(workspace,prefs,optionsFor,layoutFor,warn)
    const open=prefs.open
    prefs.beforeEdit=async()=>{
      try{await workspace.refresh(workspace.available()?prefs.editKeys:undefined);return !this.stopped}
      catch{warn('未能更新设置。请检查工作空间后重试。');return false}
    }
    prefs.open=async()=>{if(await prefs.beforeEdit())open()}
    const armWelcome=()=>{
      this.welcomeOpen?.dispose()
      this.welcomeOpen=this.welcome.wanted()
        ?bindWelcomeOpen(window,id+dockType,this.panels,this.welcome.show):null
    }
    this.welcome=createWelcome(document,choices,'siyuan-two-navigator',prefs,armWelcome)
    prefs.onReplaySaved=box=>!this.stopped&&this.welcome.wanted()&&this.welcomeOpen?.replayVisible(box)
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
    this.welcomeOpen?.dispose()
    this.welcome?.dispose()
    this.unbindMoveKeys?.()
    this.folderActions?.dispose()
    this.panels?.forEach(dispose=>dispose())
    this.prefs?.dispose()
    this.panels=null
    return this.workspace?.close()
  }
}
