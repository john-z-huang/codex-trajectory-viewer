import { TARGET_SESSION_TITLE } from "./harness/fixtures.js";
export function checksFor() {
  return [
    "empty workspace",
    "local project filtering by name and path, focus and reset",
    "local projects, root groups, subagents, Guardian reviews, session IDs and switching",
    "pinned projects, temporary search, collapse and configuration",
    "empty pins, search by session title and retained tab",
    "unique activity during a parent interaction with multiple replies",
    "manual session opening",
    "protocol activity and JSON",
    "agent activity filter, kind, metadata and raw JSON across views",
    "filter and pagination",
    "turn selector, summary and cross-view filters",
    "ordered activity groups, spans and folding in both views",
    "sticky turn and group pickers, filtered options and repeated group IDs",
    "tree and source navigation",
    "parallel time",
    "child thread",
    "related child turns, pagination and reused tabs",
    "group start navigation, round trip and ambiguous links",
    "return from child messages with independent IDs to the originating parent group",
    "guardian review",
    "API HTTP 200",
    "console",
    "local network",
  ];
}
export const PAGE_SCRIPT = `async()=>{
// 两个命令行浏览器共享同一组真实页面断言。
const title=${JSON.stringify(TARGET_SESSION_TITLE)};
const wait=async(fn,name)=>{
 for(let i=0;i<120;i++){const value=fn();if(value)return value;await new Promise(resolve=>setTimeout(resolve,50))}
 throw Error('未找到 '+name+' '+document.body.innerText.slice(0,320))
};
const one=selector=>document.querySelector(selector);
const all=selector=>[...document.querySelectorAll(selector)];
const panel='.session-tab-panel:not([hidden]) ';
const inPanel=selector=>one(panel+selector);
const has=word=>inPanel('.history')?.textContent.includes(word);
const relation=word=>all(panel+'.history-relations button').find(n=>n.textContent.includes(word));
// 分别检查置顶项目、临时搜索、整组折叠和本地配置保存，结束后恢复合成配置。
const pins=()=>one('.session-list[aria-label="置顶项目列表"]');
const temporary=()=>one('.session-list[aria-label="临时搜索结果"]');
const projectInput=()=>one('.search-box input');
const inputText=(field,value)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,value);field.dispatchEvent(new Event('input',{bubbles:true}))};
const editPins=async()=>{one('.project-section-heading button').click();return wait(()=>one('.pin-dialog[open]'),'配置弹窗')};
const project=await wait(()=>pins()?.querySelector('.project-heading'),'置顶项目');
await wait(()=>pins().textContent.includes(title),'置顶会话');
const headingCount=list=>list.querySelector('.project-heading > span:last-child')?.textContent;
if(headingCount(pins())!=='2'||!pins().querySelector('.session-group-toggle').textContent.includes('3 个会话'))throw Error('置顶项目应显示两个根会话，首组应含三个会话');
if(pins().textContent.includes('Temporary conversation')||temporary())throw Error('启动时展示了未置顶会话');
project.click();
await wait(()=>project.getAttribute('aria-expanded')==='false'&&!pins().textContent.includes(title),'完整收起项目');
if(headingCount(pins())!=='2')throw Error('折叠项目后根会话数变化');
project.click();
await wait(()=>pins().textContent.includes(title),'重新展开项目');
// 目录包含置顶和未置顶项目。代理沿父级计入根项目，切换目录不关闭标签。
const picker=()=>one('.project-trigger');
const catalogList=()=>one('.session-list[aria-label="项目会话列表"]');
picker().click();
const choice=await wait(()=>one('.project-choice[title="/synthetic/project"]'),'本地项目目录');
if(all('.project-choice').length!==2||choice.querySelector('.project-count').textContent!=='2 个会话')throw Error('下拉框应只计活动和归档根会话');
if(choice.getBoundingClientRect().width>one('.sidebar').clientWidth)throw Error('项目选项溢出侧栏');
const projectFilter=()=>one('.project-filter');
const input=projectFilter();
if(document.activeElement!==input)throw Error('展开项目目录后应聚焦筛选框');
input.click();
inputText(input,'  OTHer ');
const onlyProject=path=>all('.project-choice').length===1&&one('.project-choice').title===path;
await wait(()=>onlyProject('/synthetic/other'),'项目名局部匹配');
if(document.activeElement!==input||projectInput().value||temporary())throw Error('筛选项目时失焦或改变会话搜索');
inputText(input,'/synthetic/missing');
await wait(()=>!one('.project-choice')&&one('.project-options [role="status"]')?.textContent==='没有匹配的项目','无匹配项目');
inputText(input,'');
await wait(()=>all('.project-choice').length===2,'清空项目筛选');
inputText(input,'THETIC/PRO');
await wait(()=>onlyProject('/synthetic/project'),'按完整路径中的片段筛选');
const filteredChoice=one('.project-choice');
filteredChoice.focus();
filteredChoice.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
await wait(()=>!one('.project-options')&&document.activeElement===picker(),'退出下拉框并恢复焦点');
picker().click();
(await wait(()=>one('.project-choice[title="/synthetic/project"]'),'重新展开项目目录')).click();
const catalogGroups=()=>[...catalogList().querySelectorAll('.session-group-toggle')];
const catalogItems=()=>[...catalogList().querySelectorAll('.session-item')];
await wait(()=>catalogList()&&catalogGroups().length===2,'按主会话和归档根会话分组');
if(headingCount(catalogList())!=='2')throw Error('项目会话标题应只统计根会话');
if(catalogItems().length||!catalogGroups()[0].textContent.includes(title)||!catalogGroups()[0].textContent.includes('3 个会话'))throw Error('项目会话默认展开或根组计数错误');
catalogGroups()[0].click();
await wait(()=>catalogItems().length===3,'展开主会话、子代理与 Guardian');
if(one('.session-tab-panel')||!catalogItems()[0].textContent.includes(title)||!catalogList().textContent.includes('CLI smoke child')||!catalogList().textContent.includes('Guardian review'))throw Error('展开组提前打开详情或代理归属异常');
inputText(projectInput(),'Guardian review');
await wait(()=>catalogGroups().length===1&&catalogItems().length===2&&catalogItems()[0].textContent.includes(title)&&catalogItems()[1].textContent.includes('Guardian review'),'筛选审查会话保留根会话');
if(picker().querySelector('.project-count').textContent!=='2 个会话'||headingCount(catalogList())!=='2')throw Error('选择项目或筛选后根会话数变化');
if(!catalogGroups()[0].textContent.includes('3 个会话'))throw Error('筛选后组内会话总数变化');
inputText(projectInput(),'archived');
const archivedGroup=await wait(()=>catalogGroups().length===1&&catalogGroups()[0].textContent.includes('archived')&&catalogGroups()[0],'筛选归档根会话');
archivedGroup.click();
const archivedRow=await wait(()=>catalogList().querySelectorAll('.session-item').length===1&&catalogList().querySelector('.session-item'),'按归档线程 ID 筛选');
if(archivedRow.querySelector('.project-session-id').textContent!=='archived')throw Error('会话 ID 缺失');
archivedRow.click();
await wait(()=>inPanel('h1')?.textContent==='合成会话 archived'&&has('合成回复'),'从目录打开归档会话');
picker().click();
await wait(()=>projectFilter()?.value===''&&all('.project-choice').length===2,'重新打开项目目录重置筛选');
inputText(projectFilter(),'synthetic/oth');
await wait(()=>onlyProject('/synthetic/other'),'项目会话内按路径切换');
if(projectInput().value!=='archived')throw Error('筛选目录改变了原项目的会话筛选');
projectFilter().dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
await wait(()=>catalogList()?.textContent.includes('Temporary conversation')&&!projectInput().value,'切换项目并清除局部筛选');
if(catalogList().textContent.includes(title)||!has('合成回复'))throw Error('切换项目混入旧列表或丢失标签');
one('.project-section-heading button').click();
await wait(()=>pins()?.textContent.includes(title)&&has('合成回复'),'返回置顶且保留详情');
one('.session-tab-close').click();
await wait(()=>!one('.session-tab-panel'),'关闭目录打开的标签');
inputText(projectInput(),'other');
await wait(()=>temporary()?.textContent.includes('Temporary conversation'),'搜索其他项目');
if(pins().textContent.includes('Temporary conversation'))throw Error('搜索结果混入置顶列表');
const dialog=await editPins();
const suggestion=dialog.querySelector('select');
suggestion.value='/synthetic/other';
suggestion.dispatchEvent(new Event('change',{bubbles:true}));
await wait(()=>dialog.querySelector('[aria-label="移除 /synthetic/other"]'),'从结果新增置顶');
dialog.querySelector('.pin-save').click();
await wait(()=>!one('.pin-dialog')&&pins().textContent.includes('Temporary conversation')&&!temporary()?.textContent.includes('Temporary conversation'),'保存后按置顶范围刷新');
inputText(projectInput(),'');
await wait(()=>!temporary()&&pins().textContent.includes(title),'清空临时列表');
const cancel=await editPins();
cancel.querySelector('[aria-label="移除 /synthetic/other"]').click();
await wait(()=>!cancel.querySelector('[aria-label="移除 /synthetic/other"]'),'取消前确认已从草稿移除');
cancel.querySelector('footer button').click();
await wait(()=>!one('.pin-dialog')&&pins().textContent.includes('Temporary conversation'),'取消配置修改');
const remove=await editPins();
remove.querySelector('[aria-label="移除 /synthetic/other"]').click();
await wait(()=>!remove.querySelector('[aria-label="移除 /synthetic/other"]'),'保存前确认已从草稿移除');
remove.querySelector('.pin-save').click();
await wait(()=>!one('.pin-dialog')&&!pins().textContent.includes('Temporary conversation'),'删除置顶项目');
// 模拟首次使用时的空配置，验证搜索结果的标签独立于侧栏的临时列表。
const clear=await editPins();
for(const path of ['/synthetic/project','/synthetic/review']){
 const selector='[aria-label="移除 '+path+'"]';
 clear.querySelector(selector).click();
 await wait(()=>!clear.querySelector(selector),'移除已配置路径');
}
clear.querySelector('.pin-save').click();
await wait(()=>!one('.pin-dialog')&&pins().textContent.includes('还没有置顶项目')&&!one('.project-heading'),'空配置提示');
inputText(projectInput(),'Temporary conversation');
(await wait(()=>temporary()?.querySelector('.session-group-toggle'),'按会话标题搜索')).click();
(await wait(()=>temporary()?.querySelector('.session-item'),'展开临时会话')).click();
await wait(()=>has('合成回复'),'打开临时会话');
await wait(()=>temporary().textContent.includes('Temporary worker new')&&relation('Temporary worker new'),'从首屏补齐侧栏和详情中的代理');
if(relation('Temporary worker older')||pins().textContent.includes('Temporary worker'))throw Error('未读轮次或临时代理越界');
const kind=()=>inPanel('select[aria-label="活动类型"]');
const pick=(field,value)=>{field.value=value;field.dispatchEvent(new Event('change',{bubbles:true}))};
const checkAgentActivity=async()=>{
 const option=[...kind().options].find(o=>o.value==='subAgentActivity');
 if(option?.textContent!=='代理活动')throw Error('代理活动选项名称异常');
 pick(kind(),option.value);
 const card=await wait(()=>all(panel+'.history-card').length===1&&inPanel('[data-kind=subAgentActivity]'),'只显示代理活动');
 if(card.querySelector('pre')||card.querySelector('header strong').textContent!=='代理活动')throw Error('代理活动未结构化展示');
 const history=inPanel('.history'), previous=history.style.maxWidth;
 history.style.maxWidth='360px';
 const check=row=>{
  const fields=row.querySelector('.agent-activity');
  for(const value of ['启动','started','/root/synthetic-worker-with-a-long-unbroken-agent-path','temporary-new','synthetic-model','high']){
   if(!fields?.innerText.includes(value))throw Error('缺少代理活动字段 '+value);
  }
  if(row.scrollWidth>row.clientWidth+1||fields.scrollWidth>fields.clientWidth+1)throw Error('代理活动字段溢出');
 };
 check(card);
 card.querySelector('footer button').click();
 const raw=JSON.parse((await wait(()=>card.querySelector('pre'),'代理活动协议 JSON')).textContent);
 if(raw.kind!=='started'||raw.agentThreadId!=='temporary-new')throw Error('代理活动原值丢失');
 card.querySelector('header button').click();
 const node=await wait(()=>inPanel('.history-node .history-link'),'代理活动在树中查看');
 check(node);
 if(node.querySelector('b').textContent!=='代理活动'||kind().value!==option.value)throw Error('会话树代理活动类型或筛选异常');
 node.click();
 await wait(()=>inPanel('.history-card'),'返回代理活动卡片');
 history.style.maxWidth=previous;
 pick(kind(),'');
 await wait(()=>has('合成回复')&&!kind().value,'恢复全部类型');
};
const checkDialogue=()=>{
 const status=inPanel('.local-status');
 if(!status?.textContent.includes('已读取')||!status.textContent.includes('首轮前合成指令'))throw Error('会话级指令缺失');
 const rows=all(panel+'.history-card[data-kind=localHistory]').map(node=>node.textContent).join(' ');
 for(const marker of ['轮次内合成指令','注入方未知','system','/synthetic/world','skills/list','mcpServerStatus/list','本地 JSONL']){
   if(!rows.includes(marker))throw Error('本地记录缺失 '+marker);
 }
 for(const [key,count] of [['instructions',4],['world',3],['skills',2],['mcp',2],['skillCatalog',1],['mcpCatalog',1]]){
 if(Number(inPanel('[data-dialogue-type='+key+']').dataset.count)!==count)throw Error('重点内容计数错误 '+key);
 }
 const card=key=>inPanel('.history-card[data-kind='+key+']');
 const input=all(panel+'.history-card[data-kind=userMessage]').find(n=>n.textContent.includes('合成环境'));
 if(!input||!input.textContent.match(/指令与上下文.*合成指令.*环境与世界状态.*合成环境.*用户正文.*合成正文.*demo-skill/s))throw Error('上下文顺序错误');
 if(!card('hookPrompt').textContent.includes('只读钩子正文')||!card('dynamicToolCall').textContent.includes('技能列表结果')||!card('functionCallOutput').textContent.includes('服务查询结果'))throw Error('对话正文不完整');
};
checkDialogue();
const catalogLists=all(panel+'.history-card .injected-list');
if(catalogLists.length!==4)throw Error('注入清单分类不完整');
for(const [index,marker] of ['/demo/sample/SKILL.md','mcp__demo','plain_tool'].entries()){
 const list=catalogLists[index];
 list.querySelector('summary').click();
 await wait(()=>list.open&&list.innerText.includes(marker),'展开注入清单 '+index);
 list.querySelector('summary').click();
}
const probeSearch=inPanel('input[type=search]');
inputText(probeSearch,'MCP__DEMO_PROBE');
await wait(()=>inPanel('.injected-list[open]')?.innerText.includes('mcp__demo_probe')&&inPanel('.local-record[data-event=world_state]')?.innerText.includes('新增或更新 · mcp__demo_probe'),'搜索展开命中清单和状态');
if(!inPanel('.local-record[data-event=world_state]').innerText.includes('移除 · mcp__obsolete'))throw Error('未标出工具移除');
inputText(probeSearch,'');
await wait(()=>inPanel('[data-kind=userMessage]')&&!inPanel('.injected-list[open]')&&!inPanel('.local-record[data-event=world_state]')?.innerText.includes('mcp__demo_probe'),'清除搜索恢复折叠');
const state=inPanel('.local-record[data-event=world_state]');
if(!state.textContent.includes('增量更新')||state.textContent.includes('synthetic-readonly'))throw Error('状态没有按需展开');
state.querySelector('summary').click();
await wait(()=>state.textContent.includes('synthetic-readonly'),'展开权限');
const usage=inPanel('.local-record[data-event=token_usage_record]');
if(!usage.querySelector('.local-metrics')?.textContent.includes('3,138'))throw Error('用量指标错误');
usage.querySelector('summary').click();
await wait(()=>usage.textContent.includes('7,777'),'展开累计用量');
const result=inPanel('.local-record[data-event=custom_tool_call_output]').closest('article');
if(!result.textContent.includes('合成工具返回值')||!inPanel('.local-record[data-event=function_call]').textContent.includes('合成技能参数'))throw Error('工具内容不完整');
if(!result.textContent.includes('合成调用输入')||!result.querySelector('[data-event=custom_tool_call]'))throw Error('工具请求和结果未合并');
const task=inPanel('.local-record[data-event=task_started]').closest('article');
if(!task.querySelector('[data-event=task_complete]')||!(task.compareDocumentPosition(result)&Node.DOCUMENT_POSITION_FOLLOWING))throw Error('轮次未按开始位置合并');
const phases=result.querySelectorAll('.phase-json');
if(phases.length!==2)throw Error('缺少两端原始 JSON');
const previousClipboard=Object.getOwnPropertyDescriptor(navigator,'clipboard');
let copied='';
Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{copied=value}}});
try{
 for(const [i,type] of ['custom_tool_call','custom_tool_call_output'].entries()){
  const [toggle,copy]=phases[i].querySelectorAll('button');
  toggle.click();
  const original=(await wait(()=>phases[i].querySelector('pre'),'展开原始记录')).textContent;
  const record=JSON.parse(original);
  if(record.payload.type!==type||record.payload.call_id!=='local-skills')throw Error('原始记录归属错误');
  copy.click();
  await wait(()=>copied===original&&phases[i].textContent.includes('已复制'),'复制对应原文');
  toggle.click();
  await wait(()=>!phases[i].querySelector('pre'),'收起原始记录');
 }
}finally{
 if(previousClipboard)Object.defineProperty(navigator,'clipboard',previousClipboard);
 else delete navigator.clipboard;
}
await checkAgentActivity();
const loadAll=all(panel+'.history-page button').find(button=>button.textContent==='加载全部更早轮次');
if(!loadAll)throw Error('缺少完整加载入口');
loadAll.click();
await wait(()=>temporary().textContent.includes('Temporary worker older')&&relation('Temporary worker older')&&relation('Temporary worker new'),'翻页后两处保留所有子代理');
await wait(()=>inPanel('[data-dialogue-type=sleep]')?.textContent.includes('当前会话没有该内容'),'完整历史固定缺失提示');
const rawAgent=inPanel('[data-dialogue-type=agent_message]');
if(!rawAgent.textContent.includes('本地历史中未发现该类型记录')||!rawAgent.textContent.includes('相关完成条目 · AgentMessage 1 项')||inPanel('[data-dialogue-type=AgentMessage]').dataset.count!=='1')throw Error('嵌套证据混入原始记录');
const limits=inPanel('.dialogue-limits');
if(!limits.textContent.includes('暂未支持该类型查询')||!limits.textContent.includes('历史接口未提供该内容'))throw Error('查询能力未区分');
if(inPanel('[data-dialogue-type=instructions]').dataset.count!=='4')throw Error('切换视图后指令计数变化');
inputText(projectInput(),'');
await wait(()=>!temporary()&&has('合成回复')&&one('.session-tabs').textContent.includes('Temporary conversation'),'清空搜索保留已打开标签');
(await wait(()=>relation('Temporary worker older'),'清空搜索保留已发现代理')).click();
await wait(()=>inPanel('h1')?.textContent==='Temporary worker older'&&relation('父会话'),'补查代理可打开并关联回父线程');
if(!inPanel('.local-status')?.textContent.includes('无法读取本地线程索引')||inPanel('.dialogue-types').textContent.includes('无法读取'))throw Error('索引错误未集中显示');
if(!inPanel('[data-dialogue-type=sleep]').textContent.includes('当前会话没有该内容')||!inPanel('[data-dialogue-type=function_call]').textContent.includes('本地读取失败'))throw Error('子会话来源判定异常');
if(inPanel('.local-status')?.textContent.includes('首轮前合成指令'))throw Error('本地补充串入子代理');
if(inPanel('[data-dialogue-type=hookPrompt]').dataset.count!=='0')throw Error('类型清单串入父会话');
const info=()=>inPanel('.session-info').textContent;
if(!info().includes('会话目标 · 当前会话没有该内容')||!info().includes('会话附件 · 当前会话没有该内容')||info().includes('attachment-84'))throw Error('子会话空值或切换异常');
// 先切到子会话树，再从父侧点击交互条目，验证两种视图均聚焦同一目标。
const switchView=index=>all(panel+'.history-tools [role=tab]')[index].click();
switchView(1);
await wait(()=>inPanel('.history-tree'),'子代理树');
relation('父会话').click();
await wait(()=>inPanel('h1')?.textContent==='Temporary conversation','切回临时父会话');
if(inPanel('.local-status')?.textContent.includes('无法读取'))throw Error('父会话残留读取警告');
if(!info().includes('只读验证')||!info().includes('attachment-84'))throw Error('父会话目标或附件未恢复');
const attachment=inPanel('.session-info > details:last-child');
attachment.querySelector('summary').click();
if(!attachment.open||!attachment.innerText.includes('false'))throw Error('附件布尔值没有显示');
attachment.querySelector('summary').click();
switchView(1);
const openPeer=async id=>(await wait(()=>all(panel+'[data-group-id='+id+'] .history-node button').find(b=>b.textContent.includes('查看关联会话')),'交互入口 '+id)).click();
await openPeer('earlier-worker');
const focusedGroup=id=>inPanel('[data-group-id='+id+'][data-located=true] > summary')===document.activeElement;
await wait(()=>focusedGroup('progress-4')&&inPanel('.history-tree')&&has('按交互时间定位')&&!inPanel('.group-notice'),'多次回发时定位交互中的进度说明');
switchView(0);
await wait(()=>focusedGroup('progress-4')&&inPanel('.history-card'),'轨迹视图保留时间定位');
switchView(1);
await openPeer('reply-5');
await wait(()=>focusedGroup('earlier-worker')&&!inPanel('.group-notice'),'返回原交互组');
all('.session-tab-close').at(-1).click();
await wait(()=>inPanel('h1')?.textContent==='Temporary conversation','关闭补查代理标签');
picker().click();
(await wait(()=>one('.project-choice[title="/synthetic/other"]'),'重新查询本地项目')).click();
const relatedGroup=await wait(()=>catalogList()&&catalogGroups().length===1&&catalogGroups()[0].textContent.includes('3 个会话')&&catalogGroups()[0],'两页补查的代理归入同一根会话');
relatedGroup.click();
await wait(()=>catalogList()?.textContent.includes('Temporary worker older')&&catalogItems().length===3,'两页详情补齐两个代理');
if(picker().querySelector('.project-count').textContent!=='1 个会话'||headingCount(catalogList())!=='1')throw Error('补查的代理不应计入项目根会话数');
one('.project-section-heading button').click();
await wait(()=>pins()&&has('合成回复'),'从项目目录返回空置顶列表');
one('.session-tab-close').click();
await wait(()=>one('.welcome'),'关闭临时标签');
const restore=await editPins();
for(const path of ['/synthetic/project','/synthetic/review']){
 inputText(restore.querySelector('input'),path);
 await wait(()=>!restore.querySelector('form button').disabled,'路径输入生效');
 restore.querySelector('form button').click();
 await wait(()=>restore.querySelector('[aria-label="移除 '+path+'"]'),'添加路径');
}
restore.querySelector('.pin-save').click();
await wait(()=>!one('.pin-dialog')&&pins().textContent.includes(title),'手动添加后恢复置顶列表');
const persisted=await (await fetch('/api/pinned-projects')).json();
if(persisted.pinnedProjects.join(',')!=='/synthetic/project,/synthetic/review')throw Error('置顶项目文件未恢复');
const group=await wait(()=>all('.session-group-toggle').find(node=>node.textContent.includes(title)),'会话组');
if(!one('.welcome')||one('.history'))throw Error('意外自动打开会话');
if(!group.textContent.includes('3 个会话')||all('.session-group-toggle').some(n=>n.textContent.includes('Guardian review')))throw Error('子会话未归组');
group.click();
await wait(()=>all('.session-item').some(n=>n.textContent.includes('Guardian会话'))&&all('.session-item').some(n=>n.textContent.includes('子代理会话')),'侧栏代理类型');
(await wait(()=>all('.session-item').find(node=>node.textContent.includes(title)),'打开目标会话')).click();
await wait(()=>has('synthetic output')&&has('合成工具结果')&&has('futureActivity'),'完整活动');
const views=()=>all(panel+'.history-tools [role=tab]');
const checkAgentLinks=()=>{
 if(!relation('子代理会话')?.checkVisibility()||!relation('Guardian会话')?.checkVisibility())throw Error('详情顶部缺少关联会话入口');
};
const turns=()=>inPanel('select[aria-label="会话轮次"]');
const groupPicker=()=>inPanel('.history-tools select[aria-label="定位活动组"]');
const onlyTurn=id=>all(panel+'.history-turn').length===1&&inPanel('.history-turn').dataset.turnId===id;
const overview=()=>inPanel('.turn-overview');
// 校验同一轮在两个视图中沿用相同的组号，过滤时不泄露隐藏条目的统计。
const groups=()=>all(panel+'[data-turn-id=latest] .activity-group');
const toolGroup=()=>groups().find(g=>g.querySelector('summary .group-category')?.textContent==='工具活动');
const checkLocation=async (turnId,groupId,fallback=false)=>{
 const target=await wait(()=>all(panel+'.activity-group[data-located=true]').find(g=>g.dataset.groupId===groupId&&g.closest('.history-turn').dataset.turnId===turnId),'定位活动组 '+turnId+' / '+groupId);
 const heading=target.querySelector('summary');
 await wait(()=>target.open&&heading.checkVisibility()&&document.activeElement===heading,'展开并聚焦活动组标题');
 const top=heading.getBoundingClientRect().top;
 const bar=inPanel('.history-tools').getBoundingClientRect().bottom;
 if(top<bar-1||top>innerHeight-30)throw Error('活动组标题被遮挡 '+top+' / '+bar);
 if(target.offsetHeight>innerHeight&&Math.abs(top-bar-8)>2)throw Error('长活动组未从组首开始 '+top+' / '+bar);
 if(!!target.querySelector('.group-notice')!==fallback)throw Error('未唯一匹配的提示异常');
};
const locateTools=async ()=>{
 const picker=groupPicker();
 const options=[...picker.options].slice(1);
 const tool=options.find(o=>o.textContent.includes('工具活动'));
 if(options.length!==all(panel+'.activity-group').length||!tool?.textContent.includes('第 2 组'))throw Error('活动组定位选项异常');
 const target=toolGroup();
 target.open=false;
 const tree=target.closest('.history-turn > details');
 if(tree)tree.open=false;
 pick(picker,tool.value);
 await checkLocation('latest','cmd');
};
// 两个关联轮次都有同一个组 ID。滚到底部后从工具栏定位，验证轮次范围与组首焦点。
const checkStickyPicker=async()=>{
 const scroller=one(panel.trim());
 const history=inPanel('.history');
 const picker=groupPicker();
 const previous=history.style.maxWidth;
 for(const width of [previous,'360px']){
  history.style.maxWidth=width;
  scroller.scrollTop=scroller.scrollHeight;
  await wait(()=>scroller.scrollTop>0&&inPanel('.turn-overview').getBoundingClientRect().bottom<scroller.getBoundingClientRect().top,'滚动离开第一轮摘要');
  const bar=inPanel('.history-tools').getBoundingClientRect();
  const turnBox=turns().getBoundingClientRect();
  const groupBox=picker.getBoundingClientRect();
  if(Math.abs(bar.top-scroller.getBoundingClientRect().top)>1||Math.abs(turnBox.top-groupBox.top)>1||turnBox.right>groupBox.left||groupBox.right>bar.right+1)throw Error('轮次与活动组未并排固定在面板顶部');
  if(document.elementFromPoint(groupBox.left+groupBox.width/2,groupBox.top+groupBox.height/2)!==picker)throw Error('活动组定位框被遮挡');
 }
 history.style.maxWidth=previous;
 const byTurn=number=>[...picker.options].find(o=>o.textContent.startsWith('第 '+number+' 轮 · 第 1 组'));
 const first=byTurn(1),third=byTurn(3);
 if(!first||!third||first.value===third.value||byTurn(2))throw Error('关联轮次的活动组范围或编号错误');
 pick(picker,third.value);
 await checkLocation('child-b','in');
 pick(picker,first.value);
 await checkLocation('child-a','in');
 if(turns().value||all(panel+'.history-turn').length!==2)throw Error('定位活动组意外改变轮次筛选');
 const agents=[...picker.options].find(o=>o.textContent.startsWith('第 1 轮 · ')&&o.textContent.includes('代理活动'));
 pick(picker,agents.value);
 await checkLocation('child-a','child-first');
};
const checkGroups=(selector,filtered)=>{
 const tools=toolGroup();
 const heading=tools?.querySelector('summary').textContent;
 if(!heading?.includes('第 2 组')||!heading.includes('命令执行 1')||!tools.open)throw Error('工具组标题或展开状态异常');
 if(filtered){
  if(groupPicker().options.length!==2||!groupPicker().options[1].textContent.includes('第 2 组 · 工具活动 · 1 项'))throw Error('定位列表未同步可见活动');
  if(groups().length!==1||!heading.includes('匹配 1 / 2 项')||heading.includes('MCP')||heading.includes('跨度'))throw Error('筛选改变了原始组或统计范围');
  return;
 }
 if(groups().length!==5||!heading.includes('MCP 工具 1')||!heading.includes('跨度 150 ms'))throw Error('完整活动分组异常');
 const rows=tools.querySelectorAll(selector);
 if(rows.length!==2||!rows[0].textContent.includes('echo synthetic')||!rows[1].textContent.includes('lookup'))throw Error('组内条目顺序异常');
 // 原生详情折叠后可能保留子元素的布局矩形，直接检查可见性及组高度。
 const expandedHeight=tools.offsetHeight;
 tools.querySelector('summary').click();
 if(tools.open)throw Error('工具活动组未折叠');
 if(!groups()[0].open)throw Error('折叠影响了相邻活动组');
 if(rows[0].checkVisibility()||tools.offsetHeight>=expandedHeight)throw Error('折叠后工具条目仍占据可见区域');
 tools.querySelector('summary').click();
 if(!tools.open||!rows[0].checkVisibility()||tools.offsetHeight!==expandedHeight)throw Error('展开活动组失败');
};
if(views().map(node=>node.textContent).join('/')!=='会话轨迹/会话树'||views()[0].ariaSelected!=='true')throw Error('视图异常');
checkAgentLinks();
if(all(panel+'.history-tools select').length!==3||all(panel+'.group-picker').length!==1||!overview().textContent.includes('5 个活动组'))throw Error('活动组总数或筛选控件异常');
checkGroups('.history-card',false);
const commandFields=inPanel('[data-kind=commandExecution] .activity-fields');
commandFields.querySelector('summary').click();
await wait(()=>commandFields.innerText.includes('退出码')&&commandFields.innerText.includes('1000'),'活动扩展字段');
commandFields.querySelector('summary').click();
await locateTools();
await locateTools();
if(!turns().options[1].textContent.startsWith('第 1 轮 · 合成问题')||overview().querySelector('h2').textContent!=='第 1 轮'||overview().textContent.includes('**合成问题**'))throw Error('首屏轮次正向编号或预览异常');
inPanel('.history-card footer button').click();
await wait(()=>inPanel('.history-card footer button[aria-expanded=true]')&&has('"userMessage"'),'协议 JSON');
const typeRow=key=>inPanel('.dialogue-types [data-dialogue-type="'+key+'"]');
const inventory=inPanel('.dialogue-types');
inventory.querySelector('summary').click();
if(!inventory.querySelector('summary').textContent.includes('尚未读完')||!typeRow('plan').innerText.includes('待确认')||typeRow('userMessage').dataset.count!=='1')throw Error('未读完时提前判缺');
inventory.querySelector('summary').click();
const search=inPanel('input[type=search]');
const change=value=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(search,value);search.dispatchEvent(new Event('input',{bubbles:true}))};
change('较早的历史');
await wait(()=>!inPanel('.history-card'),'过滤活动');
inPanel('.history-page button').click();
await wait(()=>inPanel('.history-card')?.textContent.includes('较早的历史'),'向前搜索');
if(typeRow('plan').dataset.count!=='1'||!typeRow('hookPrompt').textContent.includes('当前会话没有该内容')||!typeRow('function_call').textContent.includes('本地读取失败'))throw Error('较早页面统计未更新');
change('');
await wait(()=>inPanel('[data-kind=commandExecution]'),'清空筛选');
if(turns().options.length!==3||!turns().options[1].textContent.startsWith('第 1 轮 · 较早的历史')||!turns().options[2].textContent.startsWith('第 2 轮 · 合成问题'))throw Error('翻页后轮次正向编号异常');
pick(turns(),'earlier');
await wait(()=>onlyTurn('earlier')&&overview().textContent.includes('第 1 轮'),'选择较早轮次');
inPanel('[aria-label="下一轮"]').click();
await wait(()=>onlyTurn('latest')&&overview().textContent.includes('合成回复'),'下一轮摘要');
pick(kind(),'commandExecution');
change('synthetic');
await wait(()=>all(panel+'.history-card').length===1&&overview().textContent.includes('整轮 6 项活动')&&overview().textContent.includes('匹配 1 项'),'整轮与可见活动计数');
checkGroups('.history-card',true);
views()[1].click();
await wait(()=>onlyTurn('latest')&&turns().value==='latest'&&all(panel+'.history-node').length===1,'会话树共享筛选');
checkGroups('.history-node',true);
if(typeRow('plan').dataset.count!=='1'||typeRow('userMessage').dataset.count!=='1')throw Error('筛选或切换视图改变了类型统计');
inPanel('.turn-details > summary').click();
await wait(()=>inPanel('.turn-details[open] dd code')?.textContent==='latest','轮次元数据');
inPanel('[aria-label="上一轮"]').click();
await wait(()=>turns().value==='earlier'&&has('本轮没有匹配的活动'),'单轮空结果');
if(!groupPicker()?.disabled||groupPicker().options.length!==1)throw Error('无可见组时应保留并禁用定位框');
inPanel('.history-page-actions button').click();
await wait(()=>!turns().value&&!kind().value&&!search.value&&all(panel+'.history-turn').length===2,'清除所有筛选');
views()[0].click();
await wait(()=>inPanel('[data-kind=commandExecution]'),'恢复完整轨迹');
inPanel('[data-kind=commandExecution] header button').click();
await wait(()=>views()[1].ariaSelected==='true'&&has('并行时长 50 ms'),'会话树统计');
checkAgentLinks();
checkGroups('.history-node',false);
await wait(()=>document.activeElement===toolGroup().querySelector('.history-node'),'在组内定位节点');
await locateTools();
(await wait(()=>all(panel+'.history-link').find(n=>n.textContent.includes('echo synthetic')),'命令节点')).click();
await wait(()=>inPanel('[data-selected=true] [data-kind=commandExecution]'),'返回活动');
await wait(()=>document.activeElement===toolGroup().querySelector('[data-key]'),'返回组内原始条目');
(await wait(()=>relation('Guardian会话'),'审查入口')).click();
await wait(()=>inPanel('h1')?.textContent==='Guardian review'&&has('合成回复'),'审查详情');
pick(turns(),'latest');
await wait(()=>turns().value==='latest'&&onlyTurn('latest'),'单独选择审查轮次');
inPanel('.history-page button').click();
await wait(()=>turns().options.length===3&&turns().value==='latest'&&onlyTurn('latest')&&overview().textContent.includes('第 2 轮'),'前插历史保留当前轮次');
(await wait(()=>relation('父会话'),'返回主会话')).click();
await wait(()=>inPanel('h1')?.textContent===title&&all('.session-tabs [role=tab]').length===2,'复用主会话标签');
if(turns().value)throw Error('标签之间的轮次选择互相影响');
(await wait(()=>relation('子代理会话'),'子代理入口')).click();
await wait(()=>all('.session-tabs [role=tab]').length===3&&has('paginated')&&has('合成回复'),'子代理跳转');
if(inPanel('.linked-turns')||!onlyTurn('child-new'))throw Error('普通入口意外限定轮次或预读历史');
views()[1].click();
await wait(()=>inPanel('.history-tree')&&views()[1].ariaSelected==='true','子代理会话树');
// 同一标签先留有其他筛选，再从两个不同的根轮次进入子代理。
pick(kind(),'commandExecution');
inputText(inPanel('input[type=search]'),'不存在的命令');
await wait(()=>!inPanel('.history-turn'),'子会话原有筛选');
const linkFrom=async id=>{
 (await wait(()=>relation('父会话'),'返回根会话')).click();
 await wait(()=>inPanel('h1')?.textContent===title,'根会话标签激活');
 views()[1].click();
 const group=id==='earlier'?'parent-first':'interact';
 const link=await wait(()=>all(panel+'[data-turn-id='+id+'] [data-group-id='+group+'] .history-node button').filter(n=>n.textContent.includes('查看关联会话')).at(-1),'树内子代理入口');
 link.click();
 await wait(()=>inPanel('.linked-turns')&&has('已读完'),'子会话跨页匹配');
};
await linkFrom('earlier');
await checkLocation('child-a','child-first');
// 父会话首轮的创建、等待分属两组。每次通过同一条子代理消息返回各自的来源组。
const openAgentItem=async (turnId,itemId)=>{
 const row=await wait(()=>all(panel+'.history-node').find(n=>n.dataset.key===JSON.stringify([turnId,itemId])),'代理活动 '+itemId);
 const link=[...row.querySelectorAll('button')].find(n=>n.textContent.includes('查看关联会话'));
 if(!link)throw Error('代理活动缺少跳转入口 '+itemId);
 link.click();
};
await openAgentItem('child-a','child-reply');
await checkLocation('earlier','parent-first');
await openAgentItem('earlier','wait-child');
await checkLocation('child-a','child-first');
await openAgentItem('child-a','child-reply');
await checkLocation('earlier','wait-child');
await openAgentItem('earlier','delegate');
await checkLocation('child-a','child-first');
const backLink=all(panel+'[data-group-id=child-first] .history-node button').filter(n=>n.textContent.includes('查看关联会话'))[1];
backLink.click();
await wait(()=>inPanel('h1')?.textContent===title,'从子代理组内返回父会话');
await checkLocation('earlier','parent-first');
all(panel+'[data-group-id=parent-first] .history-node button').filter(n=>n.textContent.includes('查看关联会话'))[1].click();
await checkLocation('child-a','child-first');
const visibleTurns=()=>all(panel+'.history-turn').map(row=>row.dataset.turnId).join(',');
if(visibleTurns()!=='child-a,child-b'||turns().options.length!==3||!has('匹配 2 轮')||kind().value||inPanel('input[type=search]').value)throw Error('多轮匹配或原有筛选重置异常');
if(!turns().options[1].textContent.startsWith('第 1 轮 · ')||!turns().options[2].textContent.startsWith('第 3 轮 · '))throw Error('关联筛选改变了子会话轮次原序号');
await checkStickyPicker();
views()[0].click();
await wait(()=>inPanel('.history-card')&&visibleTurns()==='child-a,child-b','两视图统一关联范围');
await checkLocation('child-a','child-first');
await checkStickyPicker();
pick(turns(),'child-a');
await wait(()=>onlyTurn('child-a'),'进一步选择某一关联轮次');
await linkFrom('latest');
await checkLocation('child-new','in',true);
if(turns().value!=='child-new'||!onlyTurn('child-new')||all('.session-tabs [role=tab]').length!==3)throw Error('复用子代理标签时未更新关联轮次');
inPanel('.history-page-actions button').click();
await wait(()=>!inPanel('.linked-turns')&&all(panel+'.history-turn').length===4,'解除关联轮次筛选');
(await wait(()=>relation('父会话'),'从子代理回到会话树')).click();
await wait(()=>inPanel('h1')?.textContent===title&&views()[1].ariaSelected==='true','根会话树');
pick(turns(),'earlier');
await wait(()=>onlyTurn('earlier'),'手动选中父轮次');
(await wait(()=>relation('子代理会话'),'选定轮次的顶部子代理入口')).click();
await wait(()=>inPanel('.linked-turns')&&visibleTurns()==='child-a,child-b','顶部入口沿用树中选定的轮次');
inPanel('.history-page-actions button').click();
await wait(()=>!inPanel('.linked-turns'),'清除顶部入口的关联');
await linkFrom('earlier');
if(visibleTurns()!=='child-a,child-b')throw Error('重复跳转同一轮未重新应用关联');
(await wait(()=>relation('父会话'),'返回已选轮次的根会话')).click();
await wait(()=>inPanel('h1')?.textContent===title&&onlyTurn('earlier'),'保留父会话原选择');
pick(turns(),'');
await wait(()=>all(panel+'.history-turn').length===2,'恢复全部父轮次');
(await wait(()=>relation('子代理会话'),'返回子会话')).click();
await wait(()=>inPanel('.linked-turns')&&visibleTurns()==='child-a,child-b','普通切换保留筛选');
await linkFrom('latest');
if(!onlyTurn('child-new'))throw Error('未切换到最新轮次');
views()[1].click();
await wait(()=>inPanel('.history-tree')&&onlyTurn('child-new'),'筛选后的子代理会话树');
return {smokePassed:true,views:views().length}
}`;
