import {defineConfig} from 'vite';
import {fileURLToPath} from 'node:url';

export default defineConfig({server:{fs:{deny:['**/private-input/**','**/data/**','**/ops/**','**/*.xlsx','**/*.log','**/*.{key,p12,pfx}','.env','.env.*','*.{crt,pem}','**/.git/**','**/*.sqlite*','**/*.db','**/*.db-*','**/auth-backups/**']}},build:{rollupOptions:{input:{
  main:fileURLToPath(new URL('./index.html',import.meta.url)),
  auth:fileURLToPath(new URL('./auth.html',import.meta.url))
}}}});
