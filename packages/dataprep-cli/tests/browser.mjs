// Import the shipped browser modules directly. No application changes or network.
import {readFileSync} from 'node:fs'
import {deepStrictEqual, throws} from 'node:assert/strict'
import {parseCSV, serializeCSV, readContract, pipelineRecipe, previewRecipe,
  investigate, fingerprint} from '../../../csv.js'

const file = name => readFileSync(new URL('../fixtures/'+name, import.meta.url),'utf8')
const json = name => JSON.parse(file(name+'.json'))
async function metrics(data, rules) {
  const {missing,duplicates,cells,checks} = investigate(data,rules)
  return {rows:data.rows.length,columns:data.columns.length,cells,missing,duplicates,
    sha256:await fingerprint(data),
    checks:checks.map(({active,checked,count},i)=>({
      rule:i+1,kind:rules[i].kind,active,checked,failed:count
    }))}
}
function prepare(c) {
  const data=parseCSV(c.csv ?? file('example.csv'),c.sep==='tab'?'\t':',')
  const demo=c.name==='example'
  const {rules}=readContract(demo?json('contract'):{
    kind:'dataprep-contract',version:1,rules:c.rules??[]})
  const plan=demo?json('pipeline'):c.ops && {kind:'dataprep-pipeline',version:1,
    columns:c.columns??data.columns,operations:c.ops}
  const preview=plan && previewRecipe(data,pipelineRecipe(plan,data.columns).recipe,rules)
  return {data,rules,preview}
}
const results={}
for (const c of json('cases')) {
  if (c.error) {
    throws(()=>prepare(c),undefined,c.name)
    continue
  }
  const {data,rules,preview}=prepare(c)
  const item=results[c.name]={before:await metrics(data,rules)}
  if (preview) {
    item.after=await metrics(preview.result.data,rules)
    item.steps=preview.changes.map(({op,affected,from,to})=>({type:op.type,affected,entered:from,kept:to}))
    item.csv=serializeCSV(preview.result.data)
  }
}
if(process.argv.includes('--print')) console.log(JSON.stringify(results,null,2))
else deepStrictEqual(results,json('golden'))

// Simulate interruption between staged operations using the engine progress hook.
const {stageWithHistory} = await import('../../../csv.js')
const original = parseCSV(file('example.csv'))
const snapshot = structuredClone(original)
const {recipe} = pipelineRecipe(json('pipeline'),original.columns)
throws(()=>stageWithHistory(original,recipe,d=>d,[],step=>{
  if(step===2) throw Error('interrupted')
}), /interrupted/)
deepStrictEqual(original,snapshot)
