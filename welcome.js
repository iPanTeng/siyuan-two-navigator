// One owner per plugin instance, independent of dock creation/visibility.
function createWelcome(doc,choices,id){
  let panel,shown=false,disposed=false
  function dismiss(){
    if(!panel)return
    const old=panel
    panel=null
    old.close()
    old.remove()
  }
  function show(){
    if(shown||disposed||choices.welcomeSeen)return
    const depth=choices.depth
    const intro=depth===0?'当前为「仅手动指定」。你可以在插件设置中启用按层级分栏，下面是两级目录的示例。':
      depth===2?'从笔记本下面的第一层算起，默认前两级显示在目录栏，第三级及以下显示在笔记栏。':
        '当前前 '+depth+' 级显示在目录栏，其余显示在笔记栏。下图是两级目录的示例。'
    const box=panel=doc.createElement('dialog')
    box.className='two-nav-dialog two-nav-welcome'
    box.setAttribute('aria-label','左边选目录，右边看笔记')
    const icon=name=>'<svg aria-hidden="true"><use href="#icon'+name+'"></use></svg>'
    box.innerHTML='<header><img alt="" src="/plugins/'+encodeURIComponent(id)+'/icon.png">Two Navigator</header>'+
      '<h2>左边选目录，右边看笔记</h2><p>'+intro+'</p>'+
      '<div class="example"><div><b>目录栏</b>'+
      '<div>⌄ '+icon('Notebook')+'我的笔记本</div><div>⌄ '+icon('Folder')+'生活</div>'+
      '<div>'+icon('Folder')+'旅行计划</div></div><div><b>笔记栏</b>'+
      ['行李清单','住宿备选','三日行程'].map(t=>'<div>'+icon('File')+t+'</div>').join('')+
      '</div></div><div class="hint">'+icon('Edit')+'<span><b>右键点击文档</b>，可以指定它显示在哪一栏。</span></div>'+
      '<div class="hint">'+icon('Settings')+'<span>在<b>插件设置</b>中，可以调整默认目录层级。</span></div>'+
      '<div class="two-nav-actions"><button type="button" class="primary">知道了</button></div>'
    const button=box.querySelector('button')
    button.onclick=()=>{
      if(disposed||panel!==box)return
      choices.set('welcomeSeen',true)
      dismiss()
    }
    box.oncancel=e=>{e.preventDefault();dismiss()}
    doc.body.append(box)
    box.showModal()
    shown=true
    button.focus()
  }
  return {show,dispose(){disposed=true;dismiss()}}
}
module.exports={createWelcome}
