// Inline artwork keeps the examples independent of the host icon set and document IDs.
const icons={
  file:'<path d="M5 4a2 2 0 0 1 2-2h7l6 6v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM14 2v6h6"/>',
  folder:'<path d="M2 6a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z"/>',
  full:'<path fill="currentColor" d="M2 6a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z"/>',
  book:'<rect x="3" y="2" width="17" height="20" rx="3" fill="currentColor"/><circle cx="15.5" cy="7" r="2" fill="white" stroke="none"/>',
  down:'<path d="m5 9 7 7 7-7"/>',
  left:'<rect x="2" y="3" width="20" height="18" rx="2"/><path d="M10 4v16"/><path d="M4 5h4v14H4z" fill="currentColor" opacity=".28" stroke="none"/>',
  right:'<g transform="translate(24 0) scale(-1 1)"><rect x="2" y="3" width="20" height="18" rx="2"/><path d="M10 4v16"/><path d="M4 5h4v14H4z" fill="currentColor" opacity=".28" stroke="none"/></g>',
  mouse:'<rect x="5" y="2" width="14" height="20" rx="7"/><path d="M5 10h14M12 2v8"/><path fill="currentColor" d="M12 2a7 7 0 0 1 7 7v1h-7Z"/>',
  gear:'<path d="m10 2-.7 2.3-2.2 1.3-2.4-.5-2 3.6 1.7 1.8v3l-1.7 1.8 2 3.6 2.4-.5 2.2 1.3L10 22h4l.7-2.3 2.2-1.3 2.4.5 2-3.6-1.7-1.8v-3l1.7-1.8-2-3.6-2.4.5-2.2-1.3L14 2z"/><circle cx="12" cy="12" r="3.3"/>',
  toR:'<path d="M3 12h17m-6-6 6 6-6 6"/>',
  toL:'<g transform="translate(24 0) scale(-1 1)"><path d="M3 12h17m-6-6 6 6-6 6"/></g>',
  search:'<circle cx="10" cy="10" r="7.5"/><path d="m16 16 6 6"/>',
  sort:'<path d="M5 3v17m-4-4 4 4 4-4M10 4h11m-11 5h8m-8 5h5"/>',
  dots:'<path stroke-width="4" d="M12 4v.1M12 12v.1M12 20v.1"/>',
  collapse:'<path d="m5 3 7 6 7-6M5 21l7-6 7 6"/>',
  tree:'<path d="M2 3h8v6H2zm10 8h10v4H12zm0 7h10v4H12zM6 9v11h6m-6-7h6"/>',
  paint:'<path d="M12 22C6 22 2 18 2 12S7 2 13 2s9 5 9 9c0 5-5 3-7 4-3 2 4 7-3 7Z"/><path stroke-width="2.5" d="M7 11v.1M10 7v.1M15 7v.1M18 10v.1"/>',
  manage:'<path d="M2 6a2 2 0 012-2h5l2.5 3H20a2 2 0 012 2v9a2 2 0 01-2 2H4a2 2 0 01-2-2ZM12 10v7m-3.5-3.5h7"/>',
  focus:'<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2"/><path d="M12 1v5M12 18v5M1 12h5M18 12h5"/>',
  reset:'<path d="M3 10a9 9 0 119 11 9 9 0 01-8-5M3 4v6h6"/>',
}

function icon(name,cls=''){
  return `<svg class="${cls}" aria-hidden="true" viewBox="0 0 24 24">${icons[name]}</svg>`
}

// The diagrams are illustrations only. Never mount a live tree or settings form here.
function row(style,glyph,title,count=0,chevron=''){
  const extra=style.includes('source')?`<span class="wg-mouse">${icon('mouse')}右键</span>`:
    count?`<span class="wg-count">${count}</span>`:''
  return `<div class="wg-row ${style}">${chevron?icon('down','wg-chevron '+chevron):''}${icon(glyph)}<span>${title}</span>${extra}</div>`
}
function scene(label,tree,heading,notes,{fold=false,bar='',direction=''}={}){
  function pane(side,title,tools,rows){
    return `<div class="wg-${side}">
      <div class="wg-bar">${title}<span>${tools.map(name=>icon(name)).join('')}</span></div>
      <div class="wg-rows">${rows.join('')}</div></div>`
  }
  const arrow=direction?`<svg class="wg-arrow ${direction}" viewBox="0 0 60 28"><path d="M4 14h51m-9-8 9 8-9 8"/></svg>`:''
  return `<div class="wg-scene" role="img" aria-label="${label}">
    ${pane('tree',icon('left')+'目录导航',['tree','collapse','dots'],tree)}
    ${pane('notes',heading,['search','sort','paint',...(fold?['collapse']:[]),'right'],notes)}
    ${bar}${arrow}</div>`
}
function book(){return row('wg-book','book','长期领域',0,'open')}
function depthScene(two,settings=false){
  const tree=[book()],notes=[]
  if(!settings)tree.push(row('wg-branch','full','销售',6))
  if(two){
    tree.push(row('wg-branch','full','自学',0,'open'),row('wg-leaf wg-active','folder','读书笔记',3))
  }else{
    tree.push(row('wg-branch wg-parent','full','自学',1))
    notes.push(row('wg-active','folder','读书笔记',0,'open'))
  }
  for(const name of ['阅读清单','摘录与批注','读后感'])notes.push(row(two?'':'wg-child','file',name))
  const bar=settings?`<div class="wg-bottom">${icon('manage')}<span>${icon('gear')}</span>
    <span>长期领域　/　自学　/　读书笔记</span>${icon('focus')}${icon('reset')}</div>`:''
  const label=settings?'设置齿轮在双栏导航底部，文件夹加号的右边。':
    two?'左侧展开自学并选中读书笔记，右侧列出三篇笔记。':'左侧选中自学，在右侧展开读书笔记查看相同的三篇笔记。'
  return scene(label,tree,two?'读书笔记':'自学',notes,{fold:!two,bar})
}
function depthPage(depth){
  const intro=depth===2?'从笔记本往下数，默认前两级文档在左边，第三级起在右边。':
    depth===0?'当前为「仅手动指定」。下图对比 2 级和 1 级的显示效果。':
    `当前设置为 ${depth} 级。下图对比 2 级和 1 级的显示效果。`
  return `<p>${intro}</p>
    <h3>默认 2 级<span>「读书笔记」在左边</span></h3>${depthScene(true)}
    <h3>${depth===2?'改为':'示例'} 1 级<span>「读书笔记」在右边</span></h3>${depthScene(false)}`
}
function settingsPage(){
  return `<h3><i>1</i>点击导航左下角的齿轮</h3>${depthScene(true,true)}
    <h3><i>2</i>填入想显示的级数，点击「保存」</h3>
    <div class="wg-settings">
      <div class="wg-demo" role="img" aria-label="Two Navigator 设置。第一项默认目录层级，示例填入 1，右下角保存。">
        <strong>Two Navigator 设置</strong>
        <div class="wg-field">默认目录层级<span>1<svg viewBox="0 0 10 14"><path d="M2 5l3-3 3 3M2 9l3 3 3-3"/></svg></span></div>
        <div class="wg-omit">···</div>
        <div class="wg-options"><span>恢复默认</span>取消<span>保存</span></div>
      </div>
      <div class="wg-levels"><strong>左侧显示几级？</strong>
        <div><b>2</b>前两级（默认）</div><div><b>1</b>仅第一级</div><div><b>0</b>仅手动指定</div>
      </div>
    </div>`
}
function switchScene(toNotes){
  // Both sides show the same document. Only the original children determine its icon.
  const target=style=>row(style,toNotes?'folder':'file',toNotes?'读书笔记':'表达',0,
    toNotes&&style==='wg-result'?'folded':'')
  const tree=[book(),row('wg-branch','full','自学',3,'open'),
    target(toNotes?'wg-leaf wg-source':'wg-leaf wg-result'),row('wg-leaf','folder','学习',1)]
  const notes=[row('','file','学习计划'),row('','file','每周清单'),
    target(toNotes?'wg-result':'wg-source'),row('','file','阅读方法')]
  const label=toNotes?'右键左侧的读书笔记，换到右侧后仍可展开。':'右键右侧的表达，换到左侧后仍保留纸张图标。'
  return scene(label,tree,'自学',notes,{fold:toNotes,direction:toNotes?'to-right':'to-left'})
}
function switchPage(){
  return `<p>手动选择优先于默认设置。正文、图标和层级不变。</p>
    <h3>在目录栏右键选择 <strong>${icon('file')}显示在笔记栏</strong></h3>${switchScene(true)}
    <h3>在笔记栏右键选择 <strong>${icon('folder')}显示在目录栏</strong></h3>${switchScene(false)}`
}
const pages=[
  ['左边选目录，右边看笔记',depthPage],
  ['调整默认目录层级',settingsPage],
  ['右键指定文档显示在哪一栏',switchPage]
]

// Restoration, shortcuts and other plugins can open the dock without a user click.
// Only a trusted N click or a local, confirmed replay can start the guide.
// A replay targets the already visible panel, never a later automatic restore.
function bindWelcomeOpen(win,type,panels,show){
  let pending=null,frame=null,until=0
  function cancel(){
    pending=null
    if(frame!==null)win.cancelAnimationFrame(frame)
    frame=null
  }
  function dispose(){
    cancel()
    win.removeEventListener('click',click,true)
  }
  function visible(){
    for(const panel of panels.values())if(panel.isVisible())return panel
  }
  function check(){
    frame=null
    if(!pending)return
    const {button,panel:target}=pending
    if(button&&(!button.isConnected||!button.classList.contains('dock__item--active'))){
      cancel()
      return
    }
    if(target&&!target.isVisible()){cancel();return}
    const panel=target||visible()
    // A floating or collapsed dock may still be animating. Bound only the
    // visibility wait, not the time spent reading the notebook tree.
    if(!panel){
      if(win.performance.now()<until)schedule()
      else cancel()
      return
    }
    if(!panel.isReady())return
    dispose()
    show()
  }
  function schedule(){
    if(pending&&frame===null)frame=win.requestAnimationFrame(check)
  }
  function click(e){
    const button=e.target?.closest?.('.dock__item[data-type]')
    if(!button)return
    cancel()
    if(!e.isTrusted||e.button!==0||button.dataset.type!==type)return
    if(button.classList.contains('dock__item--active')&&visible())return
    pending={button}
    until=win.performance.now()+1000
    schedule()
  }
  function replayVisible(box){
    const panel=visible()
    if(!panel)return false
    cancel()
    // Keep the background inert across the transition on large trees.
    if(box?.open&&box.isConnected&&panel.isReady()){
      if(!show(box))return false
      dispose()
      return true
    }
    pending={panel}
    schedule()
    return false
  }
  win.addEventListener('click',click,true)
  return {schedule,cancel,dispose,replayVisible}
}

// One owner per plugin instance, independent of dock creation/visibility.
function createWelcome(doc,choices,id,db,arm,notify){
  let panel,shown=false,disposed=false
  const request=()=>db?.get('tutorial')?.request
  function replayChanged(group){
    if(group==='tutorial'&&!panel&&!disposed)arm?.()
  }
  db?.listeners.add(replayChanged)
  function wanted(){
    return !disposed&&!panel&&(!!request()||(!shown&&!choices.welcomeSeen))
  }
  function dismiss(){
    if(!panel)return
    const old=panel
    panel=null
    old.close()
    old.remove()
  }
  function show(reuse){
    if(!wanted()||(reuse&&!request()))return false
    // A later request, even from a different window, belongs to its own viewing.
    const replay=db?.get('tutorial')
    let index=0
    const box=panel=reuse||doc.createElement('dialog')
    if(reuse)box.onclose=null
    function finish(completed){
      if(disposed||panel!==box)return
      dismiss()
      if(completed&&!choices.welcomeSeen)choices.set('welcomeSeen',true)
      if(!request())return
      if(replay?.request!==request()){arm?.();return}
      db.save('tutorial',{},replay).catch(error=>{
        if(disposed)return
        notify?.('教程重置开关未确认关闭。'+error.message)
        arm?.()
      })
    }
    box.className='two-nav-dialog two-nav-welcome'
    box.innerHTML=`<div class="wg-header"><img alt="" src="/plugins/${encodeURIComponent(id)}/icon.png">Two Navigator<span></span></div>
      <div class="wg-body" tabindex="0" aria-live="polite"></div>
      <div class="wg-footer"><button type="button" class="wg-prev">${icon('toL')}上一页</button>
        <button type="button" class="primary"></button></div>`
    const content=box.querySelector('.wg-body'),counter=box.querySelector('.wg-header span')
    const prev=box.querySelector('.wg-prev'),next=box.querySelector('.primary')
    function render(){
      const [title,draw]=pages[index]
      counter.textContent=`${index+1} / ${pages.length}`
      box.setAttribute('aria-label',title+' '+counter.textContent)
      content.innerHTML=`<h2>${title}</h2>${draw(choices.depth)}`
      content.scrollTop=0
      prev.hidden=index===0
      next.innerHTML=index===pages.length-1?'知道了':'下一页'+icon('toR')
    }
    prev.onclick=()=>{
      if(disposed||panel!==box||!index)return
      index--
      render()
      if(!index)next.focus()
    }
    next.onclick=()=>{
      if(disposed||panel!==box)return
      if(index<pages.length-1){
        index++
        render()
        return
      }
      finish(true)
    }
    // SiYuan's window keydown can suppress the native dialog cancel after paging.
    box.onkeydown=e=>{
      if(panel!==box||e.key!=='Escape'||e.isComposing||e.defaultPrevented)return
      e.stopPropagation()
      e.preventDefault()
      finish(false)
    }
    box.oncancel=e=>{e.preventDefault();finish(false)}
    render()
    if(reuse)box.scrollTop=0
    else{
      doc.body.append(box)
      box.showModal()
    }
    shown=true
    next.focus()
    return true
  }
  return {show,wanted,dispose(){
    disposed=true
    db?.listeners.delete(replayChanged)
    dismiss()
  }}
}
module.exports={createWelcome,bindWelcomeOpen,icon}
