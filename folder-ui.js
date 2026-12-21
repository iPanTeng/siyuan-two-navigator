const {describeRows}=require('./folders')
// Both the dock and the native tree use the same confirmation and mutation paths.
function verifiedFolderIds(result){
  return [...result.done,...result.skipped].map(row=>row.id)
}

function escapeNavMessage(text){
  return String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
}

function shouldSkipPlacement(action,remembered){
  return remembered===true&&(action==='mark'||action==='unmark')
}

function folderUI({service,moves,load,refresh,notify,canWrite,nativeConfirm,choices}){
  let dialog=null,checking=false,busy=false,disposed=false,controller=null,answer=null,sortPrompt=null
  function el(tag,parent,text,cls){
    const node=document.createElement(tag)
    if(text!=null)node.textContent=text
    if(cls)node.className=cls
    parent.append(node)
    return node
  }
  function button(parent,label,handler,cls){
    const btn=el('button',parent,label,cls)
    btn.type='button'
    btn.onclick=handler
    return btn
  }
  function dismiss(){
    sortPrompt?.cancel()
    if(!dialog)return
    if(answer){answer(null);answer=null}
    dialog.close()
    dialog.remove()
    dialog=null
  }
  function panel(title){
    dismiss()
    dialog=el('dialog',document.body,null,'two-nav-dialog')
    dialog.setAttribute('aria-label',title)
    dialog.addEventListener('cancel',e=>{e.preventDefault();if(!busy)dismiss()})
    dialog.addEventListener('keydown',e=>e.stopPropagation())
    el('h2',dialog,title)
    const body=el('div',dialog,null,'two-nav-content')
    const status=el('div',dialog,null,'two-nav-status')
    status.setAttribute('role','status')
    const bar=el('div',dialog,null,'two-nav-actions')
    const cancel=button(bar,'取消',dismiss)
    dialog.showModal()
    return {body,status,bar,cancel}
  }
  function ready(){
    if(checking||busy||disposed||sortPrompt)return false
    if(canWrite())return true
    notify('当前只读或正在处理其他操作，无法更改文档树。')
    return false
  }
  function finish(result,enabled,newItem=false){
    if(disposed)return
    const finished=verifiedFolderIds(result)
    const summary='已'+(newItem?'新建':'转换')+' '+result.done.length+' 项'+
      (result.skipped.length?'，已符合条件 '+result.skipped.length+' 项':'')
    refresh(finished[0],enabled?'folder':'note',newItem?[]:finished)
    if(!result.failed.length){
      dismiss()
      notify(summary)
      return
    }
    const {body,bar,status,cancel}=panel(newItem?'文档已创建，文件夹标记未确认':'部分标记未确认')
    el('p',body,newItem?'文档已保留。重试只处理标记，不会重复创建。':summary+'，未确认 '+result.failed.length+' 项。')
    const items=el('div',body,null,'two-nav-items')
    for(const {row,reason} of result.failed){
      el('p',items,row.label+' · '+row.id+' · '+reason)
    }
    cancel.textContent='关闭'
    button(bar,'仅重试未确认项',()=>commit(result.failed.map(x=>x.row),enabled,status),'primary')
  }
  function message(status,text){
    if(status)status.textContent=text
    else if(!disposed)notify(text)
  }
  async function perform(status,fn){
    if(!ready())return
    const state=moves.status()
    if(state.pending||state.blocked){message(status,'请先等待排序完成或刷新目录后再提交');return}
    moves.invalidate()
    const current=dialog
    busy=true
    current?.querySelectorAll('button,input,select').forEach(n=>n.disabled=true)
    try{await fn()}
    catch(error){
      if(!disposed){
        if(error.unconfirmedId){
          const {body,cancel}=panel('新建结果待核对')
          el('p',body,error.message)
          cancel.textContent='关闭'
          refresh()
        }else{
          message(status,error.message)
          current?.querySelectorAll('button,input,select').forEach(n=>n.disabled=false)
        }
      }
    }finally{busy=false}
  }
  function commit(items,enabled,status,remember=false){
    if(!items.length)return
    return perform(status,async()=>{
      if(status)status.textContent='正在核对标记…'
      const result=await service.setFolders(items,enabled,(i,n)=>{
        if(status)status.textContent='已核对 '+i+' / '+n
      },()=>!disposed)
      if(disposed)return
      if(remember&&!result.failed.length)choices.set('skipPlacementConfirm',true)
      finish(result,enabled)
    })
  }
  function create(parent,folder){
    const {body,bar,status}=panel(folder?'新建文件夹':'新建文档')
    el('p',body,'创建位置　'+parent.label)
    const input=el('input',body)
    input.placeholder=folder?'文件夹名称':'文档名称'
    input.setAttribute('aria-label',input.placeholder)
    const submit=button(bar,'新建',()=>perform(status,async()=>{
      status.textContent='正在创建…'
      if(folder){
        const result=await service.createFolder(parent,input.value)
        finish(result.result,true,true)
      }else{
        const row=await service.createDocument(parent,input.value)
        if(!disposed){dismiss();refresh(row.id,row.kind);notify('已新建文档')}
      }
    }),'primary')
    input.oninput=()=>{submit.disabled=!input.value.trim()}
    input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)submit.click()}
    submit.disabled=true
    input.focus()
  }
  function choose(info,items,enabled,scan){
    const title=scan?'批量识别文件夹':enabled?'显示在目录栏':'显示在笔记栏'
    const {body,bar,status}=panel(title)
    if(scan)el('p',body,'只列出有子文档的普通文档。请勾选用作目录的条目。')
    el('p',body,(enabled?'选中的文档将显示在左侧目录栏。':'选中的文档将显示在右侧笔记栏。')+
      '只改显示位置，正文、原图标和实际层级不变。')
    let remember
    if(!scan&&choices){
      const label=el('label',bar,null,'placement-choice')
      remember=el('input',label)
      remember.type='checkbox'
      remember.name='skipPlacementConfirm'
      remember.checked=false
      el('span',label,'不再提示')
      bar.prepend(label)
    }
    const tools=el('div',body,null,'two-nav-tools')
    const count=el('span',tools)
    const list=el('div',body,null,'two-nav-items')
    const selected=new Set(scan?[]:items)
    function update(){
      count.textContent='已选 '+selected.size+' / '+items.length
      submit.disabled=selected.size===0
      submit.textContent='确认转换'+(selected.size?'（'+selected.size+'）':'')
    }
    const submit=button(bar,'确认转换',()=>commit([...selected],enabled,status,remember?.checked===true),'primary')
    const labels=new Map()
    for(const row of items){
      const label=el('label',list)
      const box=el('input',label)
      box.type='checkbox'
      box.checked=selected.has(row)
      box.onchange=()=>{if(box.checked)selected.add(row);else selected.delete(row);update()}
      labels.set(row,box)
      const desc=el('span',label)
      el('span',desc,row.label)
      el('small',desc,row.id+' · '+row.count+' 个直属子文档')
    }
    if(items.length>1){
      for(const [label,all] of [['全选',true],['清空',false]]){
        button(tools,label,()=>{
          selected.clear()
          for(const [row,box] of labels){box.checked=all;if(all)selected.add(row)}
          update()
        })
      }
    }
    if(!items.length){
      el('p',list,'这个笔记本没有待识别的父文档。空文档也可以通过右键单独转换。')
    }
    update()
    status.textContent=scan?'扫描范围　'+info.title:'未勾选的条目不变'
  }
  async function run(action,ids,book,snapshot,expected){
    if(!ready()||dialog)return
    ids=[...ids]
    const state=moves.status()
    if(state.pending||state.blocked){
      notify(state.pending?'正在保存排序，请稍后管理文件夹':'请先刷新文档树并核对顺序')
      return
    }
    controller?.abort()
    const task=controller=new AbortController()
    const skip=shouldSkipPlacement(action,choices?.skipPlacementConfirm)
    let progress
    if(!skip){
      const {body,bar}=panel('Two Navigator')
      progress=el('p',body,'正在读取文档层级…')
      bar.querySelector('button').onclick=()=>{task.abort();dismiss()}
    }
    const loading=dialog
    checking=skip
    try{
      const rows=await load(book,task.signal)
      if(task.signal.aborted||loading!==dialog)return
      const info=describeRows(rows)
      const targets=ids.map(id=>info.get(id))
      if(!targets.length||targets.some(row=>!row))throw Error('文档已变动，请刷新后重选')
      if(expected&&targets.some((row,i)=>{
        const source=expected[i]
        return !source||source.id!==row.id||source.notebookId!==row.book||
          (skip&&!source.path)||(source.title!==undefined&&source.title!==row.title)||
          (source.depthLimit!==undefined&&source.depthLimit!==row.depthLimit)||
          (source.path&&source.path!==row.path)
      }))throw Error('文档已移动，请刷新后重选')
      const item=targets[0]
      if(snapshot){
        if(targets.length!==1||item.id!==snapshot.id||item.book!==snapshot.book||
          item.path!==snapshot.path||item.title!==snapshot.title)throw Error('文档已变化，请刷新后重选')
        if(snapshot.kind!=='book'){
          const actual=service.inspect?await service.inspect(snapshot):{kind:await service.currentKind(snapshot)}
          if(disposed||task.signal.aborted||loading!==dialog)return
          if(snapshot.kind!==actual.kind||snapshot.placement!==undefined&&actual.placement!==snapshot.placement)
            throw Error('文档类型已变化，请刷新后重选')
          Object.assign(item,actual)
        }
      }
      if(action==='new-folder'||action==='new-note'){
        create(item,action==='new-folder')
      }else{
        const scan=action==='scan'
        if(progress)progress.textContent='正在核对文档标记…'
        // A single dock context-menu target was already verified above.
        const items=snapshot&&!scan
          ?targets.filter(r=>r.kind===(action==='mark'?'note':'folder'))
          :await service.conversionCandidates(info,targets,action,task.signal)
        if(disposed||task.signal.aborted||loading!==dialog)return
        if(!scan&&!items.length)throw Error('所选文档已在目标栏')
        if(!scan&&expected){
          const original=new Map(expected.map(r=>[r.id,r]))
          if(items.some(r=>{
            const prev=original.get(r.id)
            return !prev||prev.placement!==undefined&&prev.placement!==r.placement
          }))throw Error('文档标记已变化，请重新选择')
        }
        if(skip&&choices?.confirmSkip&&!await choices.confirmSkip()){
          if(!disposed&&!task.signal.aborted&&loading===dialog)choose(null,items,action!=='unmark',false)
          return
        }
        if(disposed||task.signal.aborted||loading!==dialog)return
        if(skip){
          const selection=new Set(ids)
          if(selection.size!==ids.length||new Set(items.map(r=>r.id)).size!==items.length||
            items.some(r=>!selection.has(r.id)||r.kind!==(action==='mark'?'note':'folder')))
            throw Error('所选范围有变化，请重新选择')
          // Transfer the preflight lock to perform synchronously, without any modal.
          checking=false
          await commit(items,action==='mark',null)
        }else choose(scan?info.get(item.book):null,items,action!=='unmark',scan)
      }
    }catch(error){
      if(!task.signal.aborted&&dialog===loading){dismiss();notify(error.message)}
    }finally{if(controller===task)checking=false}
  }
  async function direct(parent){
    if(!ready()||dialog)return
    const state=moves.status()
    if(state.pending||state.blocked)return notify('请先等待排序完成或刷新目录后再新建')
    busy=true
    try{
      moves.invalidate?.()
      const title=globalThis.window?.siyuan?.languages?.untitled||'未命名'
      const row=await service.createDocument(parent,title)
      if(!disposed){refresh(row.id,row.kind);notify('已新建文档')}
    }catch(error){
      if(disposed)return
      if(error.unconfirmedId){
        const {body,cancel}=panel('新建结果待核对')
        el('p',body,error.message)
        cancel.textContent='关闭'
      }else notify(error.message)
      refresh()
    }finally{busy=false}
  }
  function commands(ids,book,knownKind,{parent,expected}={}){
    const list=[]
    const icons={'new-note':'iconAddDoc','new-folder':'iconFolder',mark:'iconFolder',unmark:'iconFile',scan:'iconSearch'}
    let created=false
    const add=(label,key)=>list.push({label,key,icon:icons[key],click:()=>{
      if(key==='new-note'&&parent&&knownKind!=='book'){
        if(parent.id!==ids[0]||parent.book!==book||parent.kind!==knownKind||
          !['folder','note'].includes(parent.kind)||parent.id===book)return
        if(created)return
        created=true
        return direct(parent)
      }
      return run(key,ids,book,parent,expected)
    }})
    if(ids.length===1){
      add('新建文件夹','new-folder')
      add('新建文档','new-note')
    }
    if(!knownKind||knownKind==='note')add('显示在目录栏','mark')
    if(!knownKind||knownKind==='folder')add('显示在笔记栏','unmark')
    if(ids.length===1)add('批量识别文件夹','scan')
    return list
  }
  function confirmSort(keep){
    const lang=globalThis.window?.siyuan?.languages
    if(typeof nativeConfirm!=='function'||!lang?.removeSorts||!lang.fileTreeDragRemoveSorts||
       (keep&&(!lang.fileTreeMoveKeepSort||!lang.fileTreeMoveKeepSortTip))){
      notify('思源排序确认不可用，已取消移动。')
      return null
    }
    return new Promise(resolve=>{
      let box,chosen=false,observer,timeout
      const finish=value=>{
        if(sortPrompt!==prompt)return
        sortPrompt=null
        observer?.disconnect()
        clearTimeout(timeout)
        resolve(value)
      }
      const prompt=sortPrompt={cancel(){
        finish(null)
        box?.destroy?.()
      }}
      function choose(value){
        if(chosen||sortPrompt!==prompt)return
        chosen=true
        // SiYuan removes the dialog after its closing animation and restores
        // focus in that same task. A timer alone cannot prove it has closed.
        const element=box.element
        const check=()=>{
          if(sortPrompt===prompt&&!element.isConnected)finish(canWrite()?value:null)
        }
        if(!element.isConnected||!element.parentNode){prompt.cancel();return}
        observer=new MutationObserver(check)
        observer.observe(element.parentNode,{childList:true})
        timeout=setTimeout(prompt.cancel,5000)
      }
      try{
        box=nativeConfirm({
          title:lang.removeSorts,
          text:lang.fileTreeDragRemoveSorts+(keep?'<br><br>'+lang.fileTreeMoveKeepSortTip:''),
          confirm:()=>choose('remove'),
          cancel:()=>finish(null),
          extraAction:keep?{label:lang.fileTreeMoveKeepSort,callback:()=>choose('keep')}:undefined
        })
        if(!box?.element||typeof box.destroy!=='function')throw Error('invalid confirm dialog')
      }catch{
        prompt.cancel()
        notify('思源排序确认不可用，已取消移动。')
      }
    })
  }
  function confirmMove({type,text,count,keep}){
    if(disposed||busy||dialog||sortPrompt||!canWrite())return null
    if(type==='sort')return confirmSort(keep)
    if(type!=='cross')return null
    return new Promise(resolve=>{
      const {body,bar,cancel}=panel('跨笔记本移动 '+count+' 项')
      answer=resolve
      const choose=value=>{answer=null;dismiss();resolve(value)}
      el('p',body,text).style.whiteSpace='pre-wrap'
      el('p',body,'子文档会一起移动，取消将保留全部原位置。')
      button(bar,'确认移动',()=>choose('ok'),'primary')
      cancel.focus()
    })
  }
  function move(plan,rows,cached,context){
    if(!ready()||dialog)return
    if(!plan.allowed||!['sort','hierarchy'].includes(plan.action?.type)){notify(plan.reason||'无效的操作');return}
    try{moves.submit(rows,plan,cached,{...context,confirm:confirmMove})?.catch(error=>notify(error.message))}
    catch(error){notify(error.message)}
  }
  function undo(rows,context){
    if(!ready()||dialog)return
    try{moves.undo(rows,{...context,confirm:confirmMove})?.catch(error=>notify(error.message))}
    catch(error){notify(error.message)}
  }
  function moveError(error,plan,skipped){
    if(disposed)return
    if(error.results){
      const {body,cancel}=panel('请核对移动结果')
      el('p',body,error.message)
      for(const text of error.results)el('p',body,text)
      cancel.textContent='关闭'
      return
    }
    const {body,cancel}=panel('请核对排序')
    el('p',body,error.message)
    if(skipped)el('p',body,'后续 '+skipped+' 次排序已取消，未写入。')
    el('p',body,'原位置　'+plan.fromLabel)
    el('small',body,'文档 ID　'+plan.id)
    cancel.textContent='关闭'
  }
  return {commands,run,move,undo,moveError,occupied:()=>checking||busy||!!dialog||!!sortPrompt,dispose(){disposed=true;controller?.abort();dismiss()}}
}
module.exports={shouldSkipPlacement,escapeNavMessage,folderUI,verifiedFolderIds}
