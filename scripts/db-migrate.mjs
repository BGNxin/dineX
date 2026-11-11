import {readFile} from 'node:fs/promises';import {resolve} from 'node:path';import {Pool} from 'pg';
if(!process.env.DATABASE_URL){console.error('DATABASE_URL is not set. Add it to .env.local.');process.exit(1)}
const pool=new Pool({connectionString:process.env.DATABASE_URL});
const client=await pool.connect();
try{await client.query('BEGIN');await client.query("SELECT set_config('dinex.business_name',$1,true)",[process.env.DINEX_BUSINESS_NAME||'DINEX']);await client.query(await readFile(resolve('db/schema.sql'),'utf8'));await client.query('COMMIT');console.log('DINEX schema is ready.')}catch(e){await client.query('ROLLBACK');console.error('Migration failed:',e);process.exitCode=1}finally{client.release();await pool.end()}
