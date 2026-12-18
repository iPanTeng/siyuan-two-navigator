const {bundle}=require('../bundle-inputs')
const fs=require('node:fs')
const read=file=>fs.readFileSync(__dirname+'/'+file,'utf8')
fs.writeFileSync(__dirname+'/index.html',`<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>思源 · Two Navigator预览</title>
<style>
body{margin:0;background:#e5e2db;min-height:100dvh}
main{width:100%;height:100dvh;overflow:hidden;}
@media(max-width:830px),(max-height:620px){main{width:100%;height:100dvh;border-radius:0}}
@media(prefers-color-scheme:dark){body{background:#191919}}
${read('../index.css')}
.two-nav-dialog.demo-menu{position:fixed;inset:auto;width:max-content;padding:5px;margin:0}
.two-nav-dialog.demo-menu::backdrop{background:transparent}
.two-nav-dialog.demo-menu button{display:block;width:100%;text-align:left}
.demo-message{position:fixed;bottom:48px;left:50%;transform:translateX(-50%);padding:8px 14px;border-radius:8px;background:#34332e;color:white;font:14px system-ui}
</style><main><div id="navigator" class="two-nav-panel"></div></main>
<script>
${bundle('preview')}
</script></html>`)
