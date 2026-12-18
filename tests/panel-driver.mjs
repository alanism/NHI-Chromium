// Playwright omits extension side panels from context.pages(). Attach to the
// actual panel target via the browser test process's private DevTools pipe.
export async function attachPanel(context, page) {
  const client = await context.newCDPSession(page);
  let target = null;
  for (let i=0;i<40;i++) {
    target = (await client.send('Target.getTargets')).targetInfos.find(t=>t.url.endsWith('/panel.html'));
    if(target)break;
    await new Promise(r=>setTimeout(r,100));
  }
  const {sessionId} = await client.send('Target.attachToTarget',{targetId:target.targetId,flatten:false});
  let id = 0;
  const handlers = new Map();
  const log=[], listeners = new Map();
  client.on('Target.receivedMessageFromTarget', event=>{
    if (event.sessionId!==sessionId) return;
    const message=JSON.parse(event.message);
    if (message.method) listeners.get(message.method)?.(message.params);
    if (message.id) handlers.get(message.id)?.(message);
    else if (/exceptionThrown|consoleAPICalled/.test(message.method)) log.push(message);
  });
  async function send(method,params) {
    const num = ++id;
    const p = new Promise(r=>handlers.set(num,r));
    await client.send('Target.sendMessageToTarget',{sessionId,message:JSON.stringify({id:num,method,params})});
    const result = await p;
    handlers.delete(num);
    if (result.error) throw new Error(JSON.stringify(result.error));
    return result.result;
  }
  await send('Runtime.enable',{});
  async function run(expression) {
    const response = await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true, userGesture:true});
    if(response.exceptionDetails)throw new Error(JSON.stringify(response.exceptionDetails));
    return response.result.value;
  }
  return {log,run,send,on:(event,handler)=>listeners.set(event,handler)};
}

// Inspect the installed reader through the test-only DevTools session. Keep
// its shadow root closed to site scripts. Dispatch real pointer events so the
// trusted-click gate is covered too.
export async function readerNodes(cdp) {
  const {root} = await cdp.send('DOM.getDocument',{depth:-1,pierce:true});
  const nodes = [];
  function visit(node) {
    if (node.nodeType === 1) {
      const attrs = {};
      for (let i=0; i<node.attributes.length; i+=2) attrs[node.attributes[i]]=node.attributes[i+1];
      nodes.push({nodeId:node.nodeId, name:node.localName, attrs});
    }
    for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) visit(child);
  }
  visit(root);
  return nodes;
}
export async function clickReader(page, cdp, action) {
  const node = (await readerNodes(cdp)).find(node=>node.attrs['data-nhi-action'] === action);
  if (!node) throw new Error('Missing reader action ' + action);
  await cdp.send('DOM.scrollIntoViewIfNeeded',{nodeId:node.nodeId});
  const {model} = await cdp.send('DOM.getBoxModel',{nodeId:node.nodeId});
  const [x1,y1,,,x2,y2] = model.border;
  await page.mouse.click((x1+x2)/2,(y1+y2)/2);
}
