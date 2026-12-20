/* Browser-only implementation of the SplitSnap demo API.
 * The original Python/FastAPI backend and Gemini integration remain unchanged.
 * This adapter stores demo groups locally and never sends data to a server.
 */
(function (root) {
  "use strict";
  const LIMIT = 100000000, KEY = "splitsnap-pages-ledger-v1";
  const sum = xs => xs.reduce((a,b)=>a+b,0);
  const copy = x => JSON.parse(JSON.stringify(x));
  const fail = message => { throw new Error(message); };
  const clean = (s,max=80) => {
    if (typeof s !== "string" || !s.trim() || s.trim().length > max) fail("Enter a valid name.");
    return s.trim();
  };
  function validMembers(ids,members) {
    if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || ids.some(id=>!members.includes(id))) fail("Choose valid, distinct group members.");
    return ids;
  }
  function amountMap(values,members) {
    const result = {};
    for (const [id, amount] of Object.entries(values || {})) {
      if (!members.includes(Number(id)) || String(Number(id)) !== id) fail("One participant is not in this group.");
      if (!Number.isSafeInteger(amount) || amount < 0 || amount > LIMIT) fail("Amounts must be non-negative integer paise.");
      if (amount) result[id] = amount;
    }
    return result;
  }
  // Largest remainder allocation. BigInt keeps intermediate multiplication exact.
  function allocate(total,weights) {
    const denominator = sum(Object.values(weights));
    if (!Number.isSafeInteger(total) || total < 0 || denominator <= 0) fail("Invalid allocation.");
    const d = BigInt(denominator), parts = Object.entries(weights).map(([id,w])=>{
      const n=BigInt(total)*BigInt(w);
      return {id:Number(id),amount:Number(n/d),remainder:n%d};
    });
    parts.sort((a,b)=>a.remainder===b.remainder?a.id-b.id:(a.remainder>b.remainder?-1:1));
    const remaining=total-sum(parts.map(x=>x.amount));
    for(let i=0;i<remaining;i++) parts[i].amount++;
    return Object.fromEntries(parts.filter(x=>x.amount).map(x=>[x.id,x.amount]));
  }
  const equalWeights = ids => Object.fromEntries(ids.map(id=>[id,1]));
  function calculate(e,members) {
    const total=e.total_paise;
    if(!Number.isSafeInteger(total)||total<=0||total>LIMIT) fail("Expense total must be positive and within the demo limit.");
    const paid=amountMap(e.paid,members);
    if(sum(Object.values(paid))!==total) fail("Payer contributions must add up exactly to the bill total.");
    let shares, details=[];
    if(e.method==="equal") shares=allocate(total,equalWeights(validMembers(e.split_members,members)));
    else if(e.method==="custom") {
      shares=amountMap(e.custom,members);
      if(sum(Object.values(shares))!==total) fail("Custom shares must add up exactly to the bill total.");
    } else if(e.method==="percentage") {
      const weights=amountMap(e.percentages,members);
      if(sum(Object.values(weights))!==10000) fail("Percentages must add up to exactly 100.00%.");
      shares=allocate(total,weights);
    } else if(e.method==="itemized") {
      let subtotal=0, base=Object.fromEntries(members.map(id=>[id,0]));
      if(!Array.isArray(e.items)||!e.items.length||e.items.length>30)fail("Add 1 to 30 receipt items.");
      for(const item of e.items){
        const cost=item.amount_paise;
        if(!Number.isSafeInteger(cost)||cost<=0||cost>LIMIT)fail("Each item must have a positive amount.");
        const parts=allocate(cost,equalWeights(validMembers(item.members,members)));
        for(const [id,amount] of Object.entries(parts))base[id]+=amount;
        subtotal+=cost; details.push({name:clean(item.name),amount_paise:cost,shares:parts});
      }
      const tax=e.tax_paise,discount=e.discount_paise;
      if(![tax,discount].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=LIMIT)||subtotal+tax-discount!==total)fail("Items + tax/fees - discount must equal the confirmed bill total.");
      shares=allocate(total,base);
    } else fail("Unknown split method.");
    if(sum(Object.values(shares))!==total)fail("Internal reconciliation failed.");
    return {total_paise:total,paid,shares,method:e.method,item_details:details};
  }
  function getGroup(store,id) {
    const g=store.groups.find(x=>x.id===id);
    if(!g)fail("Group not found.");
    return g;
  }
  function view(g) {
    const rows=g.members.map(m=>({member_id:m.id,paid_paise:0,share_paise:0,sent_paise:0,received_paise:0}));
    const byId=Object.fromEntries(rows.map(r=>[r.member_id,r]));
    for(const e of g.expenses){
      for(const [id,v] of Object.entries(e.paid))byId[id].paid_paise+=v;
      for(const [id,v] of Object.entries(e.shares))byId[id].share_paise+=v;
    }
    for(const p of g.payments){byId[p.from_id].sent_paise+=p.amount_paise;byId[p.to_id].received_paise+=p.amount_paise;}
    for(const r of rows)r.balance_paise=r.paid_paise-r.share_paise+r.sent_paise-r.received_paise;
    if(sum(rows.map(r=>r.balance_paise))!==0)fail("Ledger does not reconcile.");
    const deb=rows.filter(r=>r.balance_paise<0).map(r=>[r.member_id,-r.balance_paise]).sort((a,b)=>b[1]-a[1]||a[0]-b[0]);
    const cred=rows.filter(r=>r.balance_paise>0).map(r=>[r.member_id,r.balance_paise]).sort((a,b)=>b[1]-a[1]||a[0]-b[0]);
    const settlements=[];let i=0,j=0;
    while(i<deb.length&&j<cred.length){
      const n=Math.min(deb[i][1],cred[j][1]);
      settlements.push({from_id:deb[i][0],to_id:cred[j][0],amount_paise:n});
      deb[i][1]-=n;cred[j][1]-=n;if(!deb[i][1])i++;if(!cred[j][1])j++;
    }
    return {...copy(g),balances:rows,total_paise:sum(g.expenses.map(e=>e.total_paise)),outstanding_paise:sum(rows.map(r=>Math.max(0,r.balance_paise))),settlements};
  }
  function createGroup(store,title,names,demo=false){
    if(!Array.isArray(names)||names.length<2||names.length>12)fail("Choose 2 to 12 members.");
    const normalized=names.map(s=>clean(s,40));
    if(new Set(normalized.map(s=>s.toLowerCase())).size!==normalized.length)fail("Use unique member names.");
    const g={id:store.next++,title:clean(title),demo,members:normalized.map(name=>({id:store.next++,name})),expenses:[],payments:[]};
    if(demo){
      const ids=g.members.map(m=>m.id),[a,b,c]=ids;
      for(const [title,total,paid] of [["Guesthouse booking",120000,{[a]:100000,[b]:20000}],["Local transport",80000,{[b]:20000,[c]:60000}]]){
        g.expenses.unshift({id:store.next++,title,created_at:new Date().toISOString(),...calculate({total_paise:total,paid,method:"equal",split_members:ids},ids)});
      }
    }
    store.groups.unshift(g);return g;
  }
  function assign(g,body) {
    if(body.use_model)fail("Gemini is disabled in the browser demo.");
    const items=body.items||[], names=new Map(g.members.map(m=>[m.name.toLowerCase(),m.id])), indices=new Map(), found=new Map();
    for(let i=0;i<items.length;i++){
      const n=items[i].name.toLowerCase();
      if(items.filter(x=>x.name.toLowerCase()===n).length===1)indices.set(n,i);
    }
    for(const clause of String(body.text||"").split(";")){
      const colon=clause.indexOf(":");if(colon<0)continue;
      const who=clause.slice(0,colon).trim().toLowerCase().split(",").map(x=>x.trim()),what=clause.slice(colon+1).trim().toLowerCase();
      if(!indices.has(what))continue;
      const ids=who.length===1&&who[0]==="everyone"?g.members.map(m=>m.id):who.every(n=>names.has(n))?who.map(n=>names.get(n)):null;
      if(!ids)continue;
      const index=indices.get(what);if(!found.has(index))found.set(index,new Set());ids.forEach(id=>found.get(index).add(id));
    }
    const assignments=[...found].sort((a,b)=>a[0]-b[0]).map(([item_index,ids])=>({item_index,members:[...ids].sort((a,b)=>a-b)}));
    return {assignments,source:"offline",unassigned:items.length-assignments.length,message:"Offline rule proposal. Review before applying. Gemini is not called in this demo."};
  }
  function createAPI(storage) {
    const read=()=>{const raw=storage.getItem(KEY);return raw?JSON.parse(raw):{next:1,groups:[]};};
    const write=s=>storage.setItem(KEY,JSON.stringify(s));
    async function request(path,method="GET",body={}) {
      const store=read(), commit=g=>{write(store);return view(g);};
      if(path==="/api/health")return {status:"ok",llm_configured:false};
      if(path==="/api/groups"&&method==="GET")return store.groups.map(({id,title,demo})=>({id,title,demo}));
      if(path==="/api/groups"&&method==="POST")return commit(createGroup(store,body.title,body.members));
      if(path==="/api/demo"&&method==="POST")return commit(createGroup(store,"Weekend getaway",["Anjali","Priya","Sneha"],true));
      if(path==="/api/receipt")fail("AI scanning is disabled on the public demo. Use the sample bill.");
      const m=path.match(/^\/api\/groups\/(\d+)(?:\/(members|preview|expenses|payments|assign)(?:\/(\d+))?)?$/);
      if(!m)fail("Unknown demo operation.");
      const g=getGroup(store,Number(m[1])),ids=g.members.map(x=>x.id),action=m[2],id=Number(m[3]);
      if(!action&&method==="GET")return view(g);
      if(action==="members"&&method==="POST"){
        const name=clean(body.name,40);
        if(g.members.length>=12||g.members.some(x=>x.name.toLowerCase()===name.toLowerCase()))fail("Choose a distinct member name; maximum 12 members.");
        g.members.push({id:store.next++,name});return commit(g);
      }
      if(action==="preview"&&method==="POST")return calculate(body,ids);
      if(action==="expenses"&&method==="POST"){
        const data=calculate(body,ids);
        g.expenses.unshift({id:store.next++,title:clean(body.title),created_at:new Date().toISOString(),...data});return commit(g);
      }
      if(action==="expenses"&&method==="DELETE"){
        if(g.payments.length)fail("Undo recorded settlements before changing the expense ledger.");
        if(!g.expenses.some(e=>e.id===id))fail("Expense not found.");
        g.expenses=g.expenses.filter(e=>e.id!==id);return commit(g);
      }
      if(action==="payments"&&method==="POST"){
        const values=Object.fromEntries(view(g).balances.map(r=>[r.member_id,r.balance_paise]));
        const {from_id:a,to_id:b,amount_paise:n}=body;
        if(a===b||!(a in values)||!(b in values)||!Number.isSafeInteger(n)||n<=0||n>Math.min(-values[a],values[b]))fail("Payment no longer matches current debtor/creditor balances. Refresh and check the amount.");
        g.payments.unshift({id:store.next++,from_id:a,to_id:b,amount_paise:n,created_at:new Date().toISOString()});return commit(g);
      }
      if(action==="payments"&&method==="DELETE"){
        if(g.payments[0]?.id!==id)fail("Undo the latest recorded payment first.");
        g.payments.shift();return commit(g);
      }
      if(action==="assign"&&method==="POST")return assign(g,body);
      fail("Unknown demo operation.");
    }
    return {request};
  }
  if(typeof module!=="undefined"&&module.exports)module.exports={createAPI,calculate,allocate};
  if(typeof window!=="undefined")root.SplitSnapDemo=createAPI(root.localStorage);
})(globalThis);
