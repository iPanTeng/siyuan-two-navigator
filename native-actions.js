const {convertBlock,permittedBooks}=require('./tree-drop')
const {moveIndex}=require('./moves')
// The regular title and selection handlers own every non-matching gesture.
function openGesture(e,current){
  if(e.button===1)return current?'keep':null
  if(e.button||e.metaKey&&e.ctrlKey)return null
  const primary=e.metaKey||e.ctrlKey
  if(e.altKey&&!e.shiftKey)return primary?(current?'keep':null):'right'
  return primary&&e.shiftKey&&!e.altKey?'bottom':null
}
function iconChoice(kind,mode,children){
  if(kind==='book'||mode!==1)return 'change'
  return children?'expand':'open'
}
function closedBooks(books,showLocked){
  const locked=[],closed=[]
  for(const b of books)if(b.closed)(b.encrypted&&showLocked?locked:closed).push(b)
  return {locked,closed}
}
function createNativeLocate(request,db){
  const read=()=>window.siyuan?.config?.fileTree?.alwaysSelectOpenedFile
  async function save(value,origin){
    function check(){
      if(origin===undefined||!db.editable(origin))throw Error('会话已变化或当前不可写。')
    }
    check()
    const current=read()
    if(current===value)return
    if(typeof current!=='boolean')throw Error('无法读取思源自动定位设置。')
    await request('/api/setting/patch',{fileTree:{alwaysSelectOpenedFile:value}})
    check()
    const section=await request('/api/setting/getSection',{namespace:'fileTree'})
    check()
    const saved=section?.conf?.fileTree?.alwaysSelectOpenedFile
    if(saved!==value)throw Error('未能确认思源自动定位设置。')
    // The host notification may lag behind its reply in this window.
    window.siyuan.config.fileTree.alwaysSelectOpenedFile=saved
  }
  return {read,save}
}
function nativeActions({model,models,editors,tabs,emoji,request,token,ready,notify,refresh,refreshPins,create,children,confirm}){
  const config=()=>window.siyuan.config.fileTree||{}
  const book=id=>window.siyuan.notebooks?.find(b=>b.id===id)
  const valid=id=>typeof id==='string'&&/^\d{14}-[a-z0-9]{7}$/.test(id)
  let writing=false
  function guard(origin){
    if(!ready(origin))throw Error('当前无法更改，请先核对工作空间和写入状态。')
  }
  async function write(origin,commit,onVerified=refresh){
    if(writing)return notify('请等待上一次操作结束。')
    writing=true
    let update=refresh
    try{
      guard(origin)
      await commit(()=>guard(origin))
      update=onVerified
    }catch(error){notify(error.message||'操作结果未确认，请先核对思源文档树。')}
    finally{writing=false;update()}
  }
  function tree(){
    try{return model?.('file')}catch{return null}
  }
  function publishEntry(file,menu){
    // This command changes the file tree's editing mode. SiYuan's own row
    // switch chooses the object and owns the dialog and any subsequent write.
    const item=menu.element.querySelector('[data-id="publishAccess"]')
    if(!item)return
    const origin=token(),host=window.siyuan,element=file.element
    const available=()=>host===window.siyuan&&host.config.publish?.enable===true&&
      host.config.readonly===false&&!host.isPublish&&!writing&&ready(origin)&&
      tree()===file&&!file.disposed&&file.element===element&&element?.isConnected
    if(!available()){item.remove();return}
    const editing=()=>element.classList.contains('file-tree__publish-access--active')
    const wasEditing=editing()
    item.addEventListener('click',event=>{
      if(!available()||editing()!==wasEditing||!menu.element.contains(item)){
        event.preventDefault()
        event.stopImmediatePropagation()
        notify('发布状态或文档树已变化，请重新打开菜单。')
        return
      }
      if(wasEditing)return
      // The native click handler toggles the class and closes the shared
      // menu. Reveal only its own dock, without selecting any document.
      window.requestAnimationFrame(()=>{
        if(!available()||!editing())return
        const layout=host.layout
        const dock=[layout?.leftDock,layout?.rightDock,layout?.bottomDock]
          .find(d=>d?.data?.file===file)
        if(dock?.panelVisible!==false&&file.scrollElement?.getClientRects().length)return
        try{
          if(dock?.toggleModel&&element.ownerDocument.querySelector('.dock__item[data-type="file"]')){
            dock.toggleModel('file',true)
            return
          }
        }catch{/* The host may have moved its dock. */}
        notify('请打开思源原生文档树，在对应条目上设置发布访问权限。')
      })
    },true)
  }
  function panel(x,y){
    // Reuse SiYuan's actual dialog callbacks, feature flags, sorting and ZIP input.
    // Only touch this invocation's menu, never a subsequent global popup.
    const file=tree(),menu=file?.initMoreMenu?.()
    if(!menu){
      notify('思源原生文档树菜单尚未加载，暂时只能新建普通笔记本。')
      return false
    }
    const element=menu.element
    publishEntry(file,menu)
    // Do not turn a global sort edit into a Navigator display preference edit.
    element.querySelector('[data-id="sort"]')?.setAttribute('data-two-nav-sort-owner','')
    const button=element.querySelector('[data-id="newNotebook"]')
    button?.addEventListener('click',e=>{
      e.preventDefault()
      e.stopImmediatePropagation()
      menu.remove()
      create()
    },true)
    menu.popup({x,y})
    return true
  }
  function openBook(id){
    const b=book(id)
    if(!valid(id)||!b?.closed||!ready())return notify('笔记本状态已变化或不可用，请刷新后核对。')
    if(b.encrypted){
      // SiYuan owns the unlock dialog and the key. Never handle credentials here.
      const file=tree()
      const selector='li[data-tree-key="notebook:'+id+'"]'
      const row=file?.closeElement?.querySelector(selector)||file?.element?.querySelector(selector)
      const hit=row?.querySelector('[data-type="open"],.b3-list-item__icon')||row
      if(!hit)return notify('请在思源文档树中解锁该笔记本。')
      hit.click()
      return
    }
    return write(token(),async check=>{
      await request('/api/notebook/openNotebook',{notebook:id})
      check()
      const {notebooks}=await request('/api/notebook/lsNotebooks',{})
      if(!notebooks.some(n=>n.id===id&&!n.closed))throw Error('尚未确认笔记本已打开，请刷新。')
    })
  }
  function changeIcon(row,rect,current){
    if(!ready()||!valid(row.id)||!emoji)return notify('当前无法更换图标。')
    const origin=token(),id=row.id,isBook=row.kind==='book'
    const options={targetID:id,position:{x:rect.left,y:rect.bottom},selectedCB:icon=>{
      if(typeof icon!=='string')return
      return write(origin,async check=>{
        if(!current())throw Error('目录已变化，请重新选择图标。')
        if(isBook){
          const b=book(id)
          if(!b||b.closed||(b.icon||'')!==(row.icon||''))throw Error('笔记本已变化，请刷新。')
          await request('/api/notebook/setNotebookIcon',{notebook:id,icon})
          check()
          const saved=await request('/api/notebook/lsNotebooks',{})
          if(!saved?.notebooks?.some(n=>n.id===id&&(n.icon||'')===icon))throw Error('未确认笔记本图标，请刷新后核对。')
        }else{
          const [prior,attrs]=await Promise.all([
            request('/api/filetree/getPathByID',{id}),request('/api/attr/getBlockAttrs',{id})
          ])
          check()
          if(!current()||!prior?.path||prior.path.split('/').pop()!==id+'.sy'||
            !attrs||attrs.id&&attrs.id!==id||(attrs.icon||'')!==(row.icon||''))throw Error('文档已变化，请刷新。')
          await request('/api/attr/setBlockAttrs',{id,attrs:{icon}})
          check()
          const saved=await request('/api/attr/getBlockAttrs',{id})
          check()
          if(!saved||(saved.icon||'')!==icon)throw Error('未确认文档图标，请刷新后核对。')
          // Native editor tabs cache icons separately from the tree.
          for(const tab of models?.()?.editor||[]){
            if(tab.editor?.protyle?.block?.rootID===id)tab.parent?.setDocIcon?.(icon)
          }
          tree()?.onRename?.({box:prior.notebook,path:prior.path})
          tree()?.pinnedDocs?.scheduleRefresh?.()
        }
      })
    }}
    if(row.icon?.startsWith('api/icon/getDynamicIcon?'))options.dynamicIconURL='/'+row.icon
    emoji(options)
  }
  function fixedLayout(){
    const fixedPinnedDocs=config().fixedPinnedDocs===false
    return write(token(),async check=>{
      await request('/api/setting/patch',{fileTree:{fixedPinnedDocs}})
      check()
      const result=await request('/api/setting/getSection',{namespace:'fileTree'})
      check()
      if(result?.conf?.fileTree?.fixedPinnedDocs!==fixedPinnedDocs)throw Error('置顶区域设置未确认')
      if(config().fixedPinnedDocs!==fixedPinnedDocs){
        config().fixedPinnedDocs=fixedPinnedDocs
        tree()?.pinnedDocs?.updateLayout?.()
      }
    },refreshPins)
  }
  function arrange({kind,ids,targetID,after},current){
    if(!['books','pin','repin'].includes(kind)||!ids.length||!ids.every(valid)||
      new Set(ids).size!==ids.length||ids.includes(targetID)||targetID&&!valid(targetID))return
    return write(token(),async check=>{
      const books=kind==='books'
      async function read(){
        const data=books?(await request('/api/notebook/lsNotebooks',{})).notebooks:
          await request('/api/filetree/getPinnedDocs',{})
        check()
        if(!Array.isArray(data))throw Error('未能核对原生顺序')
        return data.filter(x=>books?!x.closed:!x.unavailable).map(x=>x.id)
      }
      const before=await read()
      if(!current()||targetID&&!before.includes(targetID)||
        books&&(config().sort!==6||!targetID||!ids.every(id=>before.includes(id)))||
        kind==='repin'&&!ids.every(id=>before.includes(id)))throw Error('列表已变化，请刷新后重新拖动。')
      if(books)await request('/api/notebook/reorder',{sourceIDs:ids,targetID,position:after?'after':'before'})
      else await request('/api/filetree/updatePinnedDocs',{ids,targetID,action:'pin',after})
      check()
      const result=await read()
      const at=result.indexOf(targetID)
      const moving=new Set(ids)
      const rest=values=>values.filter(id=>!moving.has(id))
      const offset=targetID?at+(after?1:-ids.length):result.indexOf(ids[0])
      if(offset<0||targetID&&at<0||ids.some((id,i)=>result[offset+i]!==id)||
        JSON.stringify(rest(before))!==JSON.stringify(rest(result)))throw Error('未能确认顺序，请核对思源文档树。')
      if(books)tree()?.onNotebookSortChanged?.()
      else tree()?.pinnedDocs?.scheduleRefresh?.()
    },kind==='books'?refresh:refreshPins)
  }
  async function convert(source,index,targetId,position,current,origin){
    const to=index.location(index.byId.get(targetId))
    if(!current()||!ready(origin)||writing)return
    if(source.book!==to.book){
      const from=index.byId.get(source.root)
      if(!from)return notify('找不到来源文档，请刷新后重试。')
      const text=index.location(from).label+' → '+to.label+({before:' 之前',after:' 之后',inside:' 内'})[position]
      if(await confirm({type:'cross',text,conversionTitle:'跨笔记本转换为文档'})!=='ok')return
    }
    return write(origin,guardSession=>convertBlock({request,children,books:()=>window.siyuan.notebooks,
      check(){guardSession();if(!current())throw Error('目标已变化，已取消转换。')}
    },source,index,targetId,position))
  }
  async function heading({receiver,marker,ids},rows,current,commit){
    const origin=token()
    const editor=editors?.().find(e=>e?.protyle?.wysiwyg?.element===receiver)?.protyle
    if(!editor||!ready(origin)||writing||!current())return
    const targetId=editor.block.rootID,toBook=editor.notebookId
    const index=moveIndex(rows)
    const target=index.byId.get(targetId)
    if(!target||!valid(marker.id)||!ids.every(id=>valid(id)&&index.byId.has(id)))return notify('请核对来源文档与目标编辑器。')
    const dest=index.location(target)
    const path=target.kind==='book'?'/'+targetId+'.sy':dest.path
    const sources=ids.map(id=>index.location(index.byId.get(id)))
    const boundary=()=>sources.every(src=>permittedBooks(window.siyuan.notebooks,src.book,toBook))
    if(!boundary()||dest.book!==toBook||ids.some(id=>path.split('/').includes(id)||id===targetId))
      return notify('不能转换到自身、子文档或不允许跨入的笔记本。')
    if(sources.some(src=>src.book!==toBook)){
      const text=sources.map(src=>src.label).join('、')+' → '+dest.label
      if(await confirm({type:'cross',text,conversionTitle:'跨笔记本转换为标题'})!=='ok')return
    }
    return write(origin,async check=>{
      function verify(){
        check()
        if(!current()||!boundary()||editor.disabled||editor.options?.backlinkData||
          editor.block.rootID!==targetId||editor.notebookId!==toBook||editor.wysiwyg.element!==receiver||
          !receiver.isConnected||!receiver.contains(marker.node)||marker.node.dataset.nodeId!==marker.id)
          throw Error('编辑器或拖动目标已变化，已取消转换。')
      }
      verify()
      // Check real paths in bounded batches. No pending drag is carried into
      // a replacement editor. An error cancels the whole handoff.
      for(let offset=0;offset<ids.length;offset+=4){
        const paths=await Promise.all(ids.slice(offset,offset+4).map(id=>request('/api/filetree/getPathByID',{id})))
        verify()
        if(paths.some((loc,i)=>loc?.notebook!==sources[offset+i].book||loc.path!==sources[offset+i].path))
          throw Error('来源文档已移动，已取消转换。')
      }
      const block=await request('/api/block/getBlockInfo',{id:marker.id,notebook:toBook})
      verify()
      if(block?.rootID!==targetId||block.box!==toBook||block.path!==path||block.publishAccessRequired||!commit())
        throw Error('落点已变化，未交给思源转换。')
    })
  }
  return {panel,openBook,changeIcon,config,fixedLayout,arrange,token,ready,tabs,editors,convert,heading,
    pinSocket(){
      const file=tree()
      return file?.disposed?undefined:file?.ws
    },
    rootEnabled:id=>config().boxDocEnabled===true&&!!book(id)&&!book(id).closed,
    closed:()=>closedBooks(window.siyuan.notebooks||[],config().showLockedNotebooks),
    busy:()=>writing}
}
module.exports={nativeActions,createNativeLocate,openGesture,iconChoice,closedBooks}
