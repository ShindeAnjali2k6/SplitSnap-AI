"use strict";
const $ = id => document.getElementById(id);
let group=null, groups=[], llmReady=false, method="equal", previewSnapshot=null, proposal=null, activePayment=null, imageURL=null;
let toastTimer;
function el(tag,cls="",text) {
  const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;
}
function money(paise) {
  return (paise/100).toLocaleString("en-IN",{style:"currency",currency:"INR",minimumFractionDigits:paise%100?2:0,maximumFractionDigits:2});
}
function decimal(paise){return paise==null?"":(paise/100).toFixed(2);}
function parseMoney(value,label="Amount",allowBlank=true) {
  const s=String(value).trim();
  if(!s && allowBlank)return 0;
  if(!/^\d+(\.\d{1,2})?$/.test(s))throw new Error(label+" must be a non-negative amount with up to two decimal places.");
  const [whole,frac=""]=s.split(".");
  const valuePaise=Number(whole)*100+Number(frac.padEnd(2,"0"));
  if(!Number.isSafeInteger(valuePaise)||valuePaise>100000000)throw new Error(label+" exceeds the supported limit.");
  return valuePaise;
}
function name(id){return group?.members.find(m=>m.id===Number(id))?.name||"Unknown member";}
function avatar(id) {
  const position=group.members.findIndex(m=>m.id===Number(id));
  return el("span","avatar c"+(Math.max(0,position)%5),name(id).slice(0,1).toUpperCase());
}
function toast(message){clearTimeout(toastTimer);$("toast").textContent=message;$("toast").hidden=false;toastTimer=setTimeout(()=>$("toast").hidden=true,4200);}
function error(id,text){$(id).textContent=text||"";$(id).hidden=!text;}
async function api(path, method="GET", body) {
  const options={method};
  if(body instanceof FormData)options.body=body;
  else if(body!==undefined){options.headers={"Content-Type":"application/json"};options.body=JSON.stringify(body);}
  const response=await fetch(path,options);
  let data;
  try{data=await response.json();}catch{throw new Error("Server response was unavailable. Check the terminal and retry.");}
  if(!response.ok){
    const detail=typeof data.detail==="string"?data.detail:Array.isArray(data.detail)?data.detail.map(d=>d.loc.slice(-1).join(".")+": "+d.msg).join("; "):"Request failed.";
    throw new Error(detail);
  }
  return data;
}
async function withButton(button,operation,errorId) {
  if(!button||button.disabled)return;
  button.disabled=true;
  try{if(errorId)error(errorId,"");return await operation();}
  catch(e){if(errorId)error(errorId,e.message);else toast(e.message);}
  finally{button.disabled=button.id==="save-expense"&&!previewSnapshot;}
}
function empty(container,text){container.append(el("p","empty",text));}
function btn(text,cls,handler){const b=el("button",cls,text);b.type="button";b.onclick=handler;return b;}
function get(url){return api(url);}
function setGroup(data){group=data;localStorage.setItem("splitsnap-group",String(data.id));renderGroup();}
async function refreshGroups(){
  groups=await get("/api/groups");
  const list=$("group-list");list.replaceChildren();
  groups.forEach(g=>{
    const b=btn("","group-button"+(group?.id===g.id?" active":""),async()=>{
      try{setGroup(await get("/api/groups/"+g.id));await refreshGroups();}catch(e){toast(e.message);}
    });
    b.append(el("span","group-badge",g.title.slice(0,1).toUpperCase()),el("span","title",g.title),el("span","",g.demo?"✳":"›"));list.append(b);
  });
}
function renderGroup(){
  $("loading").hidden=true;$("dashboard").hidden=false;
  $("group-title").textContent=group.title;$("breadcrumb-name").textContent=group.title;$("demo-label").hidden=!group.demo;
  $("group-subtitle").textContent=group.members.length+" friends · "+(group.demo?"Fictional sample group for experimenting":"Shared expense workspace");
  $("group-total").textContent=money(group.total_paise);$("outstanding").textContent=money(group.outstanding_paise);
  $("expense-count").textContent=group.expenses.length+" recorded expense"+(group.expenses.length===1?"":"s");
  $("hero-avatars").replaceChildren(...group.members.map(m=>avatar(m.id)));
  $("balance-list").replaceChildren();
  const max=Math.max(1,...group.balances.map(r=>Math.abs(r.balance_paise)));
  group.balances.forEach(row=>{
    const r=el("div","balance-row"),info=el("div","balance-info");
    info.append(el("strong","",name(row.member_id)),el("small","",`Paid ${money(row.paid_paise)} · Share ${money(row.share_paise)}`));
    const track=el("div","bar-track"),bar=el("div","bar"+(row.balance_paise<0?" neg":""));
    bar.style.width=(Math.abs(row.balance_paise)/max*50)+"%";
    bar.style.left=(row.balance_paise>=0?50:50-Math.abs(row.balance_paise)/max*50)+"%";track.append(bar);info.append(track);
    const amount=el("div","balance-amount"+(row.balance_paise<0?" neg":row.balance_paise===0?" zero":""));
    amount.append(document.createTextNode(money(Math.abs(row.balance_paise))),el("small","",row.balance_paise>0?"To receive":row.balance_paise<0?"To pay":"Settled"));
    r.append(avatar(row.member_id),info,amount);$("balance-list").append(r);
  });
  const exp=$("expense-list");exp.replaceChildren();
  if(!group.expenses.length)empty(exp,"No expenses yet. Add a purchase or load the sample receipt.");
  group.expenses.forEach(e=>{
    const row=el("div","expense-row"),top=el("div","expense-top"),left=el("div","expense-info"),desc=el("div");
    let payers=Object.entries(e.paid).map(([id,val])=>name(id)+" "+money(val)).join(" · ");
    desc.append(el("strong","",e.title),el("small","",e.method+" split · "+payers));left.append(el("span","expense-icon",e.method==="itemized"?"▤":"↗"),desc);top.append(left,el("span","expense-amount",money(e.total_paise)));row.append(top);
    const details=el("details","expense-detail");details.append(el("summary","","View split breakdown"),el("p","",Object.entries(e.shares).map(([id,val])=>name(id)+": "+money(val)).join("\n")));
    if(e.item_details?.length)details.append(el("p","",e.item_details.map(i=>i.name+" · "+money(i.amount_paise)+" ("+Object.keys(i.shares).map(name).join(", ")+")").join("\n")));
    const remove=btn("Delete expense","delete-expense",async()=>{if(!confirm("Delete this expense record? Balances will be recalculated."))return;await withButton(remove,async()=>{setGroup(await api(`/api/groups/${group.id}/expenses/${e.id}`,"DELETE"));toast("Expense removed.");});});
    details.append(remove);row.append(details);exp.append(row);
  });
  $("transfer-count").textContent=group.settlements.length+" transfer"+(group.settlements.length===1?"":"s");
  const settle=$("settle-list");settle.replaceChildren();
  if(!group.settlements.length)empty(settle,group.expenses.length?"All balances are settled!":"Add an expense to calculate the settlement.");
  group.settlements.forEach(p=>{
    const row=el("div","settle-row"),names=el("div","settle-names");
    const a=el("div","settle-person");a.append(avatar(p.from_id),el("strong","",name(p.from_id)));
    const b=el("div","settle-person");b.append(el("strong","",name(p.to_id)),avatar(p.to_id));names.append(a,el("span","arrow","→"),b);
    const end=el("div","settle-bottom");end.append(el("span","settlement-amount",money(p.amount_paise)),btn("Record paid","button small",()=>openPayment(p)));row.append(names,end);settle.append(row);
  });
  $("copy-plan").disabled=!group.settlements.length;
  const payments=$("payment-list");payments.replaceChildren();
  if(!group.payments.length)empty(payments,"No recorded payments yet.");
  group.payments.forEach((p,index)=>{
    const row=el("div","payment-row"),description=el("div");description.append(el("strong","",name(p.from_id)+" → "+name(p.to_id)),el("small","",money(p.amount_paise)+" · recorded locally"));row.append(description);
    if(index===0){const undoButton=btn("Undo","button small",async()=>{if(!confirm("Undo this recorded payment? This does not reverse a real transfer."))return;await withButton(undoButton,async()=>{setGroup(await api(`/api/groups/${group.id}/payments/${p.id}`,"DELETE"));toast("Record undone.");});});row.append(undoButton);}
    payments.append(row);
  });
}
function download(file,text,type="text/plain"){const url=URL.createObjectURL(new Blob([text],{type}));const a=el("a");a.href=url;a.download=file;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
$("export-report").onclick=()=>download("splitsnap-group.json",JSON.stringify(group,null,2),"application/json");
$("copy-plan").onclick=async()=>{
  const text=group.title+" — suggested settlements\n"+group.settlements.map(p=>name(p.from_id)+" pays "+name(p.to_id)+" "+money(p.amount_paise)).join("\n")+"\nRecord transfers only after they actually happen.";
  try{await navigator.clipboard.writeText(text);toast("Settlement summary copied.");}catch(e){download("splitsnap-settlements.txt",text);toast("Settlement summary downloaded.");}
};
document.querySelectorAll("[data-close]").forEach(b=>b.onclick=()=>$(b.dataset.close).close());
function openGroup(){error("group-error","");$("group-form").reset();$("group-dialog").showModal();}
$("new-group").onclick=openGroup;$("side-new").onclick=openGroup;
$("group-form").onsubmit=e=>{e.preventDefault();withButton(e.submitter,async()=>{const names=$("group-members").value.split(",").map(s=>s.trim()).filter(Boolean);setGroup(await api("/api/groups","POST",{title:$("group-name").value,members:names}));await refreshGroups();$("group-dialog").close();toast("Group created.");},"group-error");};
$("demo-button").onclick=()=>withButton($("demo-button"),async()=>{setGroup(await api("/api/demo","POST"));await refreshGroups();toast("Fictional trip loaded. Try adding or settling an expense.");});
$("add-member").onclick=()=>{$("member-form").reset();error("member-error","");$("member-dialog").showModal();};
$("member-form").onsubmit=e=>{e.preventDefault();withButton(e.submitter,async()=>{setGroup(await api(`/api/groups/${group.id}/members`,"POST",{name:$("member-name").value}));$("member-dialog").close();toast("Member added.");},"member-error");};
function openPayment(p){activePayment={...p};$("payment-form").reset();error("payment-error","");$("payment-description").textContent=name(p.from_id)+" pays "+name(p.to_id)+" up to "+money(p.amount_paise)+". No real money moves here.";$("payment-amount").value=decimal(p.amount_paise);$("payment-dialog").showModal();}
$("payment-form").onsubmit=e=>{e.preventDefault();withButton(e.submitter,async()=>{if(!$("payment-confirm").checked)throw new Error("Confirm the payment already happened.");const amount=parseMoney($("payment-amount").value,"Payment",false);setGroup(await api(`/api/groups/${group.id}/payments`,"POST",{from_id:activePayment.from_id,to_id:activePayment.to_id,amount_paise:amount}));$("payment-dialog").close();toast("Payment recorded. Balances updated.");},"payment-error");};
function invalidate(){
  previewSnapshot=null;$("save-expense").disabled=true;$("preview-status").textContent="Not verified";$("preview-status").className="status neutral";
  $("preview-result").replaceChildren(el("p","helper","Preview your draft to calculate exact shares and check the bill reconciles."));
}
function clearProposal(){proposal=null;$("suggestion").hidden=true;$("suggestion").replaceChildren();}
function checkbox(member,checked){
  const l=el("label","member-chip"),input=el("input");input.type="checkbox";input.value=String(member.id);input.checked=checked;l.append(input,document.createTextNode(member.name));return l;
}
function chips(checked){const box=el("div","member-checks");group.members.forEach(m=>box.append(checkbox(m,checked.includes(m.id))));return box;}
function memberField(member,cls,withFull){
  const row=el("div","member-field"),label=el("label");label.append(avatar(member.id),document.createTextNode(member.name));
  const input=el("input",cls);input.inputMode="decimal";input.placeholder="0.00";input.dataset.id=member.id;input.setAttribute("aria-label",cls+" for "+member.name);row.append(label,input);
  if(withFull)row.append(btn("Full","button small",()=>{document.querySelectorAll(".payer-input").forEach(x=>x.value=x===input?$("expense-total").value:"");invalidate();}));return row;
}
function selectMethod(value){
  method=value;document.querySelectorAll("[data-method]").forEach(b=>b.classList.toggle("active",b.dataset.method===method));
  $("split-editor").replaceChildren();$("item-section").hidden=method!=="itemized";
  if(method==="equal")$("split-editor").append(chips(group.members.map(m=>m.id)));
  if(method==="custom"||method==="percentage"){
    $("split-editor").append(el("p","helper",method==="custom"?"Enter each member's agreed share in rupees.":"Enter each member's percentage. The total must be 100.00%."));
    group.members.forEach(m=>$("split-editor").append(memberField(m,"split-input",false)));
  }
  if(method==="itemized"&&!$("items").children.length)addItem();
  clearProposal();invalidate();
}
document.querySelectorAll("[data-method]").forEach(b=>b.onclick=()=>selectMethod(b.dataset.method));
function addItem(item={name:"",amount_paise:null,members:[]}){
  const row=el("div","item-card"),fields=el("div","item-fields");
  const title=el("input","item-name");title.placeholder="Item name";title.maxLength=80;title.value=item.name;title.setAttribute("aria-label","Receipt item name");
  const amount=el("input","item-price");amount.inputMode="decimal";amount.placeholder="₹ amount";amount.value=decimal(item.amount_paise);amount.setAttribute("aria-label","Receipt item price");
  const remove=btn("×","remove-item",()=>{if($("items").children.length>1){row.remove();invalidate();clearProposal();}else toast("Keep at least one item.");});remove.setAttribute("aria-label","Remove item");fields.append(title,amount,remove);
  row.append(fields,chips(item.members||[]));$("items").append(row);invalidate();clearProposal();
}
$("add-item").onclick=()=>{if($("items").children.length<30)addItem();else toast("Limit: 30 items.");};
function readItems(requireAssignments=false){
  return [...$("items").querySelectorAll(".item-card")].map((row,i)=>{
    const title=row.querySelector(".item-name").value.trim(),amount=parseMoney(row.querySelector(".item-price").value,"Item "+(i+1),false);
    const members=[...row.querySelectorAll("input[type=checkbox]:checked")].map(b=>Number(b.value));
    if(!title||!amount)throw new Error("Each item needs a name and positive cost.");
    if(requireAssignments&&!members.length)throw new Error("Assign "+title+" to at least one person.");
    return {name:title,amount_paise:amount,members};
  });
}
function draft(){
  const data={title:$("expense-title").value.trim(),total_paise:parseMoney($("expense-total").value,"Total",false),
      paid:{},method,split_members:[],custom:{},percentages:{},items:[],tax_paise:0,discount_paise:0};
  if(!data.title||!data.total_paise)throw new Error("Enter an expense name and positive total.");
  document.querySelectorAll(".payer-input").forEach(input=>{const v=parseMoney(input.value,name(input.dataset.id)+" contribution");if(v)data.paid[input.dataset.id]=v;});
  if(method==="equal")data.split_members=[...$("split-editor").querySelectorAll("input:checked")].map(x=>Number(x.value));
  if(method==="custom"||method==="percentage")document.querySelectorAll(".split-input").forEach(input=>{const v=parseMoney(input.value,name(input.dataset.id)+" share");if(v)(method==="custom"?data.custom:data.percentages)[input.dataset.id]=v;});
  if(method==="itemized"){data.items=readItems(true);data.tax_paise=parseMoney($("tax").value,"Tax",false);data.discount_paise=parseMoney($("discount").value,"Discount",false);}
  return data;
}
function setReceipt(data,src,label,detail){
  selectMethod("itemized");$("items").replaceChildren();
  (data.items||[]).forEach(item=>addItem(item));
  $("expense-title").value=data.merchant||"Receipt";$("expense-total").value=decimal(data.total_paise);$("tax").value=decimal(data.tax_paise);$("discount").value=decimal(data.discount_paise);
  document.querySelectorAll(".payer-input").forEach((input,i)=>input.value=i===0?decimal(data.total_paise):"");
  $("receipt-image").src=src;$("receipt-preview").hidden=false;$("receipt-preview-title").textContent=label;$("receipt-preview-detail").textContent=detail;
  invalidate();
}
function sample(){
  const ids=group.members.map(m=>m.id),a=group.members[0].name,b=group.members[1].name;
  const demoReceipt={merchant:"The Shared Table (sample)",total_paise:75600,tax_paise:3600,discount_paise:0,items:[
    {name:"Biryani",amount_paise:24000,members:[ids[0]]},{name:"Noodles",amount_paise:18000,members:[ids[1]]},{name:"Paneer",amount_paise:30000,members:ids}]};
  setReceipt(demoReceipt,"/assets/receipt-demo.png","Fictional sample receipt","Pre-filled sample — not AI-scanned. Try unchecking a member or changing a payer.");
  $("instruction").value=`${a}: Biryani; ${b}: Noodles; Everyone: Paneer`;
}
$("sample-receipt").onclick=sample;
function openExpense(loadSample=false){
  $("expense-form").reset();error("expense-error","");$("items").replaceChildren();$("payer-editor").replaceChildren();
  group.members.forEach(m=>$("payer-editor").append(memberField(m,"payer-input",true)));
  $("receipt-preview").hidden=true;if(imageURL){URL.revokeObjectURL(imageURL);imageURL=null;}
  $("scan-button").disabled=!llmReady;$("use-ai").disabled=!llmReady;$("assistant-mode").textContent=llmReady?"AI available":"Offline syntax";
  selectMethod("equal");$("expense-dialog").showModal();if(loadSample)sample();
}
$("add-expense").onclick=()=>openExpense();$("receipt-demo").onclick=()=>openExpense(true);
$("expense-dialog").addEventListener("input",event=>{
  if(event.target.id==="instruction"||event.target.id==="use-ai"){clearProposal();return;}
  if(["receipt-consent","receipt-file"].includes(event.target.id))return;
  invalidate();if(event.target.closest("#items"))clearProposal();
});
$("receipt-file").onchange=()=>{
  const file=$("receipt-file").files[0];if(!file)return;
  if(imageURL)URL.revokeObjectURL(imageURL);
  imageURL=URL.createObjectURL(file);$("receipt-image").src=imageURL;$("receipt-preview").hidden=false;
  $("receipt-preview-title").textContent="Selected image";$("receipt-preview-detail").textContent="Review the image. Scan only if you consent to sending it to your configured provider.";
};
$("scan-button").onclick=()=>withButton($("scan-button"),async()=>{
  const file=$("receipt-file").files[0];if(!file)throw new Error("Choose a JPG, PNG or WebP receipt.");
  if(!$("receipt-consent").checked)throw new Error("Confirm receipt-sharing consent before scanning.");
  const body=new FormData();body.append("file",file);body.append("consent","true");
  const data=await api("/api/receipt","POST",body);
  if(!imageURL)imageURL=URL.createObjectURL(file);
  setReceipt(data,imageURL,"Model-extracted receipt",data.warning);
  toast(data.reconciled?"AI draft extracted. Review all numbers before saving.":"Review: extracted bill needs correction.");
},"expense-error");
$("suggest").onclick=()=>withButton($("suggest"),async()=>{
  clearProposal();const text=$("instruction").value.trim();if(!text)throw new Error("Enter assignment instructions.");
  const itemsAtRequest=JSON.stringify(readItems());
  const data=await api(`/api/groups/${group.id}/assign`,"POST",{text,items:JSON.parse(itemsAtRequest),use_model:$("use-ai").checked});
  if($("instruction").value.trim()!==text||JSON.stringify(readItems())!==itemsAtRequest)throw new Error("Draft changed while proposing assignments. Try again.");
  proposal=data;$("suggestion").hidden=false;$("suggestion").replaceChildren(el("strong","",(data.source==="llm"?"AI proposal":data.source==="fallback"?"Fallback rule proposal":"Offline rule proposal")+" · "+data.assignments.length+" item(s)"));
  $("suggestion").append(el("p","",data.message));
  const items=readItems();
  data.assignments.forEach(a=>$("suggestion").append(el("p","",items[a.item_index].name+" → "+a.members.map(name).join(", "))));
  if(data.assignments.length){
    $("suggestion").append(btn("Apply suggested assignments","button primary small",()=>{
      if(!proposal)return;const rows=$("items").querySelectorAll(".item-card");
      proposal.assignments.forEach(a=>{rows[a.item_index].querySelectorAll("input[type=checkbox]").forEach(c=>c.checked=a.members.includes(Number(c.value)));});
      clearProposal();invalidate();toast("Assignments applied to draft only. Preview before saving.");
    }));
  }
},"expense-error");
$("expense-form").onsubmit=async event=>{
  event.preventDefault();
  await withButton($("preview-button"),async()=>{
    invalidate();
    const data=draft(),snapshot=JSON.stringify(data);
    const result=await api(`/api/groups/${group.id}/preview`,"POST",data);
    if(JSON.stringify(draft())!==snapshot)throw new Error("Draft changed. Preview again.");
    previewSnapshot=snapshot;$("preview-status").textContent="Reconciled";$("preview-status").className="status ok";$("preview-result").replaceChildren();
    // Preview shows per-expense paid and owed; no group payment is recorded.
    group.members.forEach(m=>{
      const share=result.shares[m.id]||0,paid=result.paid[m.id]||0;if(!share&&!paid)return;
      const row=el("div","preview-row"),person=el("div");
      person.append(el("div","",m.name),el("small","helper","Paid "+money(paid)));row.append(person,el("strong","",money(share)));$("preview-result").append(row);
    });
    const total=el("div","preview-total");total.append(el("span","","Verified total"),el("span","",money(result.total_paise)));$("preview-result").append(total);$("save-expense").disabled=false;
  },"expense-error");
};
$("save-expense").onclick=()=>withButton($("save-expense"),async()=>{
  const data=draft();if(JSON.stringify(data)!==previewSnapshot){invalidate();throw new Error("Draft changed. Calculate and verify again.");}
  setGroup(await api(`/api/groups/${group.id}/expenses`,"POST",data));$("expense-dialog").close();toast("Expense saved. Group balances updated.");
},"expense-error");
async function init(){
  try{
    const health=await get("/api/health");llmReady=health.llm_configured;$("health").textContent=llmReady?"● AI configured":"● Manual / demo mode";$("health").classList.toggle("live",llmReady);
    const entries=await get("/api/groups");
    // First-run example is explicitly marked Demo and is saved only locally.
    if(!entries.length)setGroup(await api("/api/demo","POST"));
    else {const saved=Number(localStorage.getItem("splitsnap-group"));setGroup(await get("/api/groups/"+(entries.find(g=>g.id===saved)||entries[0]).id));}
    await refreshGroups();
  }catch(e){$("loading").textContent="Could not open workspace: "+e.message;$("health").textContent="Connection error";}
}
init();
