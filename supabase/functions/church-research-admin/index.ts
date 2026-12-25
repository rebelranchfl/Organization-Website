// Research Center server function (administrators only). First deployed 2026-11; added to the repository 2026-12-24.
// AI-Agent: Claude Code (Claude Opus 5.6) · Session: Sweep back office for Lean improvements (2026-12-24):
// document steps go through church_research_documents_api, because the private tables are not open to the web interface.
import {createClient} from "npm:@supabase/supabase-js@2.57.0";
import JSZip from "npm:jszip@3.10.1";
const url=Deno.env.get("SUPABASE_URL")!,secret=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const headers={"Content-Type":"application/json","Access-Control-Allow-Origin":"https://rebelranchministries.org","Access-Control-Allow-Headers":"authorization,apikey,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Vary":"Origin"};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
const db=createClient(url,secret,{auth:{persistSession:false}});
function safeError(e:unknown){console.error(e);return reply({error:"Processing failed; review server logs"},500)}
async function docs(action:string,payload:Record<string,unknown>={}):Promise<any>{const {data,error}=await db.rpc("church_research_documents_api",{p_action:action,p_payload:payload});if(error)throw error;return data}
function escapeXml(s:string){return s.replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&#39;/g,"'")}
async function extract(file:File):Promise<string>{
 const bytes=new Uint8Array(await file.arrayBuffer());
 if(file.name.toLowerCase().endsWith(".txt"))return new TextDecoder("utf-8",{fatal:true}).decode(bytes);
 if(file.name.toLowerCase().endsWith(".docx")){
  const zip=await JSZip.loadAsync(bytes);const xml=await zip.file("word/document.xml")?.async("string");if(!xml)throw Error("DOCX content missing");
  return escapeXml(xml.replace(/<w:tab\b[^>]*\/>/g,"\t").replace(/<w:br\b[^>]*\/>/g,"\n").replace(/<\/w:p>/g,"\n").replace(/<[^>]+>/g,"")).trim();
 }
 if(file.name.toLowerCase().endsWith(".pdf")){
  const pdfjs=await import("npm:pdfjs-dist@4.10.38/legacy/build/pdf.mjs");
  const pdf=await pdfjs.getDocument({data:bytes,disableFontFace:true,useSystemFonts:true}).promise;
  if(pdf.numPages>150)throw Error("PDF page limit exceeded");
  const pages=[];for(let i=1;i<=pdf.numPages;i++){const page=await pdf.getPage(i);const content=await page.getTextContent();pages.push("[Page "+i+"]\n"+content.items.map((x:any)=>x.str||"").join(" "))}
  return pages.join("\n\n");
 }
 throw Error("Unsupported file type");
}
function splitSections(text:string){const lines=text.replace(/\r\n/g,"\n").split(/\n{2,}|(?=\[Page \d+\])/).map(x=>x.trim()).filter(Boolean);const out:string[]=[];for(const line of lines){if(line.length>3500){for(let i=0;i<line.length;i+=3500)out.push(line.slice(i,i+3500))}else out.push(line)}return out.slice(0,500)}
function tokens(s:string){return [...new Set((s.toLowerCase().match(/[a-z]{5,}/g)||[]).filter(x=>!["which","their","there","shall","under","where","these","those","about","would","could","should","other","within","document","section"].includes(x)))]}
async function matchesFor(documentId:number,sections:any[]){
 const {sources,others}=await docs("match_inputs",{id:documentId});
 const results:any[]=[];
 for(const sec of sections){
  const body=String(sec.body).toLowerCase();const words=new Set(tokens(body));
  for(const src of sources){const terms=tokens((src.title||"")+" "+(src.citation||""));const found=terms.filter(t=>words.has(t));if(found.length>=2||((src.citation||"").length>7&&body.includes(src.citation.toLowerCase()))){results.push({document_section_id:sec.id,source_id:src.id,match_type:"candidate_source",excerpt:sec.body.slice(0,400),explanation:"Automated keyword/citation candidate: "+found.join(", ")+". Human applicability review required."})}}
  for(const other of others){const common=tokens(other.body).filter(t=>words.has(t));if(common.length>=5){results.push({document_section_id:sec.id,related_document_section_id:other.id,match_type:"possible_overlap",excerpt:sec.body.slice(0,400),explanation:"Potentially related document sections; compare wording manually. Shared terms: "+common.slice(0,12).join(", ")})}}
 }
 return (await docs("save_matches",{id:documentId,matches:results.slice(0,1000)})).saved;
}
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response(null,{headers});
 if(req.method!=="POST")return reply({error:"Method not allowed"},405);
 try{
 const token=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");if(!token)return reply({error:"Authentication required"},401);
 const {data:{user},error:authError}=await db.auth.getUser(token);if(authError||!user)return reply({error:"Invalid session"},401);
 const {data:roles,error:roleError}=await db.from("user_roles").select("role").eq("user_id",user.id);
 if(roleError||!roles?.some(r=>r.role==="admin"))return reply({error:"Administrator access required"},403);
 const contentType=req.headers.get("content-type")||"";
 if(contentType.includes("multipart/form-data")){
  const form=await req.formData();const file=form.get("file");if(!(file instanceof File))return reply({error:"File required"},400);
  if(file.size>10485760||file.size===0)return reply({error:"File must be 1 byte to 10 MB"},400);
  const ext=file.name.toLowerCase().split(".").pop();if(!["txt","docx","pdf"].includes(ext||""))return reply({error:"Only PDF, DOCX and TXT supported"},400);
  const text=await extract(file);if(!text.trim())return reply({error:"No extractable text found; scanned PDFs require OCR"},422);
  const sha=await crypto.subtle.digest("SHA-256",await file.arrayBuffer());const hash=[...new Uint8Array(sha)].map(x=>x.toString(16).padStart(2,"0")).join("");
  const path=user.id+"/"+crypto.randomUUID()+"."+ext;
  const {error:upError}=await db.storage.from("church-research-private").upload(path,file,{contentType:ext==="pdf"?"application/pdf":ext==="docx"?"application/vnd.openxmlformats-officedocument.wordprocessingml.document":"text/plain",upsert:false});if(upError)throw upError;
  const title=String(form.get("title")||file.name).trim().slice(0,240);
  const org=Number(form.get("organization_id")||0);const parts=splitSections(text);
  let added:any;
  try{added=await docs("add",{title,organization_id:org>0?org:null,document_type:ext,original_location:path,content_hash:hash,sections:parts})}
  catch(e){await db.storage.from("church-research-private").remove([path]);throw e}
  const matched=await matchesFor(added.document.id,added.sections);
  return reply({document:added.document,sections:parts.length,candidate_matches:matched},201);
 }
 const body=await req.json();const action=String(body.action||"");
 if(["overview","topic","assessment","create_assessment"].includes(action)){
  const {data,error}=await db.rpc("church_research_admin_api",{p_action:action,p_payload:body});if(error)throw error;return reply(data,action==="create_assessment"?201:200)
 }
 if(action==="documents")return reply(await docs("list"));
 if(!["document_detail","assess_document","download","reindex"].includes(action))return reply({error:"Unknown action"},400);
 const id=Number(body.id);if(!Number.isSafeInteger(id)||id<1)return reply({error:"Invalid document ID"},400);
 if(action==="assess_document"){const {data,error}=await db.rpc("church_research_assess_document",{p_document_id:id,p_title:body.title||null});if(error)throw error;return reply({report:data})}
 const detail=await docs("detail",{id});if(!detail)return reply({error:"Document not found"},404);
 if(action==="document_detail")return reply(detail);
 if(action==="reindex")return reply({candidate_matches:await matchesFor(id,detail.sections)});
 if(detail.document.storage_kind!=="supabase_private")return reply({error:"This one has no original file. Its full text is on this page."},404);
 const {data,error:se}=await db.storage.from("church-research-private").createSignedUrl(detail.document.original_location,60);if(se)throw se;return reply({url:data.signedUrl});
 }catch(e){return safeError(e)}
});
