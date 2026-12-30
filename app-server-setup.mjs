import {spawnCodex,codexSync} from './platform.mjs';
import {prepareAppServerHome,verifyAppServerHome,appServerEnvironment} from './app-server-home.mjs';
const mode=process.argv[2]||'--prepare';
if(!['--prepare','--login','--status','--logout'].includes(mode)) {console.error('Use --prepare, --login, --status, or --logout');process.exit(2);}
try{
  const home=['--prepare','--login'].includes(mode)?prepareAppServerHome():verifyAppServerHome();
  console.log('独立 App Server 登录目录：'+home);
  if(mode==='--prepare') console.log('已准备独立配置。需要用 ChatGPT 登录时，请本人执行 node app-server-setup.mjs --login。');
  else {
    const env=appServerEnvironment();
    if(mode==='--status'){
      let logged=false;try{logged=/Logged in using ChatGPT/i.test(codexSync(['login','status'],{env,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:20000}));}catch{}
      console.log(logged?'已使用 ChatGPT 登录。':'独立 App Server 未登录或尚未确认 ChatGPT 登录。');if(!logged)process.exitCode=1;
    } else if(mode==='--logout') {
      codexSync(['logout'],{env,stdio:'inherit',timeout:20000});
      console.log('仅退出独立 App Server 登录。');
    } else {
      console.log('将打开官方 Codex 登录流程，此登录与当前 Codex 配置隔离。请在浏览器自行确认。');
      const p=spawnCodex(['login'],{env,stdio:'inherit',cwd:home});
      p.on('error',()=>{console.error('无法启动 Codex 登录，请检查安装。');process.exitCode=1});
      p.on('close',code=>process.exitCode=code??1);
    }
  }
}catch(e){console.error(e.message);process.exitCode=1}
