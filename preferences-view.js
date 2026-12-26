// Render one set of controls per dialog. Changing pages never rebuilds a field.
const {icon}=require('./welcome')
const drawings={
  general:'<path d="M3 6h4m4 0h10M3 12h10m4 0h4M3 18h5m4 0h9"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="10" cy="18" r="2"/>',
  memory:'<path d="M3 10a9 9 0 119 11 9 9 0 01-8-5M3 4v6h6M12 7v5l3 2"/>',
  help:'<path d="M12 6q-4-3-10-1v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14"/>',
  cloud:'<path d="M6 19a5 5 0 010-10 7 7 0 0113 2 4 4 0 010 8z"/>',
  close:'<path d="m5 5 14 14M19 5 5 19"/>',
  plus:'<path d="M4 12h16M12 4v16"/>',minus:'<path d="M4 12h16"/>'
}
function symbol(name){
  return drawings[name]?'<svg aria-hidden="true" viewBox="0 0 24 24">'+drawings[name]+'</svg>':icon(name)
}
function option(name,title,tip=''){
  return `<label class="np-row"><span>${title}${tip?'<small>'+tip+'</small>':''}</span>
    <input type="checkbox" name="${name}" role="switch"></label>`
}
function settingsHTML({choices,preview,db},sort){
  const pages=[]
  const depth=`<div class="np-depth">
    <div class="np-between"><span>自动整理目录层级</span>
      <div class="np-step">
        <button type="button" data-step="-1" aria-label="减少一级">${symbol('minus')}</button>
        <label><input type="number" name="depth" aria-label="自动整理目录层级" min="0" max="9007199254740991" step="1" required>级</label>
        <button type="button" data-step="1" aria-label="增加一级">${symbol('plus')}</button>
      </div>
      <button type="button" data-arrange>整理</button>
    </div>
    <div class="np-example"></div>
    <small role="status" class="np-summary">对所有笔记本整理一次。之后可以手动调整。</small>
  </div>`
  const note=preview?'':'在笔记栏打开思源菜单选择排序，会恢复跟随思源，并改变原生树中当前目录的子项顺序。'
  pages.push(['general','常规设置',`${choices?depth:''}
    <label class="np-sort" title="${note}">
      <span class="np-between">笔记列表排序<select name="sort" aria-label="笔记列表排序">${sort}</select></span>
      <small>按标题排序只影响双栏显示。搜索或按标题排序时，无法拖动笔记。</small>
    </label>
    ${option('nested','搜索包含下级笔记','搜索当前目录及下级笔记的标题，不跨文件夹。')}
    ${preview?'':option('auto','自动定位当前笔记','与思源「文档 → 自动定位当前文档」共用开关。关闭后仍可手动定位。')}`])
  if(!preview)pages.push(['paint','外观与操作',`<h3>外观与操作</h3>
    <label class="np-sort">
      <span class="np-between">文件夹标记样式<select name="markStyle" aria-label="文件夹标记样式">
        <option value="line">底部横线</option>
        <option value="dot">中间小点</option>
        <option value="none">无任何提示</option>
      </select></span>
      <small>只影响标记模式和文件夹模式下的图标，隐藏提示会保留已有标记。</small>
    </label>
    ${option('purpleSelection','选中和悬停时显示紫色')}
    ${option('showMore','行尾显示 <span class="np-key">'+icon('dots')+'</span> 更多操作')}
    ${option('showAdd','行尾显示 <span class="np-key">'+symbol('plus')+'</span> 快速新建')}`])
  pages.push(['memory','浏览记忆',`<h3>重新打开时恢复</h3>
    ${option('rememberTree','当前目录和展开状态')}
    ${option('rememberWidth','栏宽和收起状态')}
    ${option('rememberScroll','目录和各笔记列表的滚动位置')}
    <small class="np-hint">这些记录仅保存在本机。关闭并保存后，会清除对应记录。</small>`])
  if(db)pages.push(['help','使用帮助',`<h3>入门教程</h3>
    <label class="np-replay"><input type="checkbox" name="replayWelcome"><span>重置教程
      <small>导航已打开时，保存后立即重看。否则下次点 N 时显示。</small>
      <small>仅在本机生效。点「知道了」或按 Esc 后自动取消勾选。</small>
    </span></label>`])
  return `<div class="np-header">
      ${preview?'':'<img alt="" src="/plugins/siyuan-two-navigator/icon.png">'}
      <h2>Two Navigator<span>｜</span>双栏导航</h2><span>功能设置</span>
      <button type="button" class="np-close" aria-label="关闭设置">${symbol('close')}</button>
    </div>
    <div class="np-body">
      <div class="np-nav" role="group" aria-label="设置分类">
        ${pages.map(([key,title],i)=>`<button type="button" data-page="${key}" aria-pressed="${!i}">${symbol(key)}${title}</button>`).join('')}
      </div>
      ${pages.map(([key,title,content],i)=>`<div class="np-page" data-panel="${key}" role="region" aria-label="${title}"${i?' hidden':''}>${content}</div>`).join('')}
    </div>
    <div class="two-nav-actions"><button>${icon('reset')}恢复默认</button>
      ${preview?'':'<span>'+symbol('cloud')+'设置可随思源同步</span>'}
      <button>取消</button><button class="primary">保存</button>
    </div>
    ${choices?`<dialog class="two-nav-dialog np-confirm" aria-label="整理所有笔记本">
      <h2>整理所有笔记本？</h2>
      <p data-rule></p>
      <p>包括已关闭的笔记本。已有的手动分栏会被覆盖，文档的实际位置不变。本次只整理一次。</p>
      <div class="np-confirm-actions">
        <button type="button" data-back autofocus>取消</button>
        <button type="button" class="primary" data-confirm>确认整理</button>
      </div>
    </dialog>`:''}`
}

// Illustrate the automatic placement rule using the tutorial's fictional notes.
function depthExample(n){
  if(!Number.isSafeInteger(n)||n<0)return '<small>请输入不小于 0 的整数。</small>'
  const message=n===0?'所有文档都将进入笔记栏。':n===2?'从笔记本往下数，前两级在左栏，第三级起在右栏。':
    '从笔记本往下数，前 '+n+' 级在左栏，其余在右栏。'
  const row=(glyph,title,level,active=false,open=false)=>
    `<div class="np-line np-indent-${level}${active?' np-active':''}">${open?icon('down'):''}${icon(glyph)}${title}</div>`
  const names=['长期领域','自学','读书笔记']
  const tree=n>2?[row('book',names[0],0,false,true),row('full',n===3?'… / 读书笔记':'… / 第 '+(n-1)+' 级',1,false,true),
    row('folder',n===3?'阅读清单':'第 '+n+' 级',2,true)]:
    names.slice(0,n+1).map((title,i)=>row(['book','full','folder'][i],title,i,i===n,i<n))
  const notes=n===0?[row('file','自学',0,false,true),row('file','读书笔记',1,false,true),row('file','阅读清单',2)]:
    n===1?[row('file','读书笔记',0,false,true),row('file','阅读清单',1),row('file','摘录与批注',1)]:
    (n===2?['阅读清单','摘录与批注','读后感']:['待读书目','正在阅读','已读书目']).map(title=>row('file',title,0))
  const heading=names[n]??(n===3?'阅读清单':'第 '+n+' 级')
  return `<small>${message}</small><div class="np-preview" aria-label="目录层级示例">
    <div><b>${icon('left')}目录导航</b>${tree.join('')}</div>
    <div><b>${icon('right')}${heading}</b>${notes.join('')}</div>
  </div>`
}
function bindSettings(box,depth){
  const nav=box.querySelectorAll('[data-page]'),pages=box.querySelectorAll('[data-panel]')
  function select(key){
    for(const link of nav)link.setAttribute('aria-pressed',String(link.dataset.page===key))
    for(const page of pages)page.hidden=page.dataset.panel!==key
  }
  for(const link of nav)link.onclick=()=>select(link.dataset.page)
  const close=box.querySelector('.np-close')
  close.onclick=()=>box.close()
  const steps=box.querySelectorAll('[data-step]')
  if(depth){
    const example=box.querySelector('.np-example')
    depth.oninput=()=>{example.innerHTML=depthExample(depth.valueAsNumber)}
    for(const step of steps)step.onclick=()=>{
      if(step.dataset.step==='1')depth.stepUp()
      else depth.stepDown()
      depth.oninput()
    }
    depth.oninput()
  }
  return {select,buttons:[close,...steps]}
}
module.exports={settingsHTML,bindSettings,depthExample}
