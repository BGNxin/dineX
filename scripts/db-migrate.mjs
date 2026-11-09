import {readFile} from 'node:fs/promises';import {resolve} from 'node:path';import {Pool} from 'pg';
if(!process.env.DATABASE_URL){console.error('DATABASE_URL is not set. Add it to .env.local.');process.exit(1)}
const pool=new Pool({connectionString:process.env.DATABASE_URL});
try{await pool.query(await readFile(resolve('db/schema.sql'),'utf8'));console.log('DINEX auth schema is ready.')}catch(e){console.error('Migration failed:',e);process.exitCode=1}finally{await pool.end()}
