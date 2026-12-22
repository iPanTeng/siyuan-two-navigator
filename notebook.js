// Matches the desktop 3.9 notebook dialog's line controls and Unicode limit.
function notebookName(raw,max=512){
  if(!raw.trim())throw Error('请输入笔记本名称')
  if(/[\r\n\u2028\u2029\t]/.test(raw))throw Error('名称不能包含换行或制表符')
  if(Array.from(raw).length>max)throw Error('名称不能超过 '+max+' 个字符')
  return raw.trim()
}

function notebookAction({Dialog,request,canWrite,token,refresh,notify,maxTitle}){
  let dialog,busy=false,disposed=false
  async function timed(url,data){
    let timer
    try{
      return await Promise.race([request(url,data),new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Error('请求超时')),10000)
      })])
    }finally{clearTimeout(timer)}
  }
  function open(){
    if(disposed||busy||dialog)return
    if(!canWrite())return notify('当前只读或正在处理其他操作，无法新建笔记本。')
    const origin=token?.()
    const box=dialog=new Dialog({
      title:'新建笔记本',beforeClose:()=>disposed||!busy,width:'min(520px,92vw)',
      content:'<div class="b3-dialog__content"><input class="b3-text-field fn__block" aria-label="笔记本名称" placeholder="笔记本名称"></div>'+
        '<div class="b3-dialog__action"><button class="b3-button b3-button--cancel" data-cancel>取消</button>'+
        '<div class="fn__space"></div><button class="b3-button b3-button--text" data-create>确定</button></div>',
      destroyCallback:()=>{if(dialog===box)dialog=null}
    })
    const input=box.element.querySelector('input'),submit=box.element.querySelector('[data-create]')
    const cancel=box.element.querySelector('[data-cancel]')
    cancel.onclick=()=>{if(!busy)box.destroy()}
    submit.onclick=async()=>{
      if(disposed||busy||dialog!==box)return
      if(!canWrite(origin))return notify('当前无法新建笔记本，请关闭后重试。')
      let name
      try{name=notebookName(input.value,maxTitle)}catch(error){notify(error.message);input.focus();return}
      busy=true
      input.disabled=cancel.disabled=submit.disabled=true
      let id,books,confirmed=false
      try{
        // Never replay a timed-out mutation or infer its ID from a name.
        try{id=(await timed('/api/notebook/createNotebook',{name}))?.notebook?.id}catch{}
        if(disposed)return
        const {notebooks}=await timed('/api/notebook/lsNotebooks',{})
        if(Array.isArray(notebooks))books=notebooks
        confirmed=!!id&&books?.some(b=>b.id===id&&!b.closed)
      }catch{/* Keep the outcome unknown. */}
      finally{
        busy=false
        if(!disposed){
          if(dialog===box)box.destroy()
          refresh(books)
          notify(confirmed?'已新建笔记本':'未能确认新建结果，请先核对思源笔记本列表，避免重复创建。')
        }
      }
    }
    input.onkeydown=e=>{
      if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){
        e.preventDefault()
        e.stopPropagation()
        submit.onclick()
      }
    }
    input.focus()
  }
  return {open,occupied:()=>busy||!!dialog,dispose(){disposed=true;dialog?.destroy();dialog=null}}
}
module.exports={notebookName,notebookAction}
