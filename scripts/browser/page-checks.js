import { TARGET_SESSION_TITLE } from "./harness/fixtures.js";
export function checksFor() {
  return [
    "empty workspace",
    "manual session opening",
    "protocol activity and JSON",
    "filter and pagination",
    "tree and source navigation",
    "parallel time",
    "child thread",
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
const group=await wait(()=>all('.session-group-toggle').find(node=>node.textContent.includes(title)),'会话组');
if(!one('.welcome')||one('.history'))throw Error('意外自动打开会话');
if(!group.textContent.includes('3 个会话')||all('.session-group-toggle').some(n=>n.textContent.includes('Guardian review')))throw Error('子会话未归组');
group.click();
await wait(()=>all('.session-item').some(n=>n.textContent.includes('Guardian会话'))&&all('.session-item').some(n=>n.textContent.includes('子代理会话')),'侧栏代理类型');
(await wait(()=>all('.session-item').find(node=>node.textContent.includes(title)),'打开目标会话')).click();
await wait(()=>has('synthetic output')&&has('合成工具结果')&&has('futureActivity'),'完整活动');
const views=()=>all(panel+'.history-tools [role=tab]');
if(views().map(node=>node.textContent).join('/')!=='会话轨迹/会话树'||views()[0].ariaSelected!=='true')throw Error('视图异常');
inPanel('.history-card footer button').click();
await wait(()=>inPanel('.history-card footer button[aria-expanded=true]')&&has('"userMessage"'),'协议 JSON');
const search=inPanel('input[type=search]');
const change=value=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(search,value);search.dispatchEvent(new Event('input',{bubbles:true}))};
change('较早的历史');
await wait(()=>!inPanel('.history-card'),'过滤活动');
inPanel('.history-page button').click();
await wait(()=>inPanel('.history-card')?.textContent.includes('较早的历史'),'向前搜索');
change('');
await wait(()=>inPanel('[data-kind=commandExecution]'),'清空筛选');
inPanel('[data-kind=commandExecution] header button').click();
await wait(()=>views()[1].ariaSelected==='true'&&has('并行时长 50 ms'),'会话树统计');
(await wait(()=>all(panel+'.history-link').find(n=>n.textContent.includes('echo synthetic')),'命令节点')).click();
await wait(()=>inPanel('[data-selected=true] [data-kind=commandExecution]'),'返回活动');
const relation=word=>all(panel+'.history-relations button').find(n=>n.textContent.includes(word));
(await wait(()=>relation('Guardian会话'),'审查入口')).click();
await wait(()=>inPanel('h1')?.textContent==='Guardian review'&&has('合成回复'),'审查详情');
(await wait(()=>relation('父会话'),'返回主会话')).click();
await wait(()=>inPanel('h1')?.textContent===title&&all('.session-tabs [role=tab]').length===2,'复用主会话标签');
(await wait(()=>relation('子代理会话'),'子代理入口')).click();
await wait(()=>all('.session-tabs [role=tab]').length===3&&has('paginated')&&has('合成回复'),'子代理跳转');
views()[1].click();
await wait(()=>inPanel('.history-tree')&&views()[1].ariaSelected==='true','子代理会话树');
return {smokePassed:true,views:views().length}
}`;
