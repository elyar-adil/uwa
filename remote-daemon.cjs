// Owner-only administration of an existing Linux SSH account. SSH transports
// an authenticated one-shot command; the daemon never binds beyond loopback.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { execFile } = require("node:child_process");
const { command } = require("./backend.cjs");
const names = [
  "backend.cjs",
  "bots.cjs",
  "cli.cjs",
  "daemon.cjs",
  "daemon-client.cjs",
  "delegations.cjs",
  "local.cjs",
  "service.cjs",
  "memory.cjs",
  "peers.cjs",
  "server-identity.cjs",
  "remote-channel.cjs",
  "worker.py",
  "remote-daemon.cjs",
  "remote-bootstrap.py",
  "nodes.cjs",
];
// Frozen exact published 2.0.18 runtime (b8b9f27). Only this known
// predecessor is eligible for the separate read-only maintenance proof;
// the ordinary current-runtime channel never negotiates a downgrade.
const PRIOR_218=Object.freeze({
  version:"2.0.18",
  runtime:"2c8358a2e96be21c676d6f10071f10ad4f65b4f21f537a9254d86395008860b2",
  manifest:Object.freeze({
  "backend.cjs": "51df154d0d19c5de1187572c3346ae1a0fb275fd7a73c3590585b7459ee6410b",
  "bots.cjs": "9449af89354f439ab1692af4239df2f94fa6b68b4014888a0f774cf6e0017b34",
  "cli.cjs": "7a182b7564f3a4d0d11bf3db0568db39b85de82c2241c1ea50640f93a89fd06c",
  "daemon.cjs": "8ac57717aba2be93ceaddcd76d0c692d5a614ffe22b25f7b56640364fad6d6a8",
  "daemon-client.cjs": "52ca7900c712819d05b4618af5c43216ae997da5922fac77e148ec66fa125133",
  "delegations.cjs": "da83e1662187bb77647425794703e6430ba75fdb7a724104d7313fb078ea53fa",
  "local.cjs": "25271b5174493ad5d648d30479b69d5df4ce04403c70796ceaf1d1bdd38921b9",
  "service.cjs": "6ba0beda5820f846413e41f371cbf21cd13a1df2f39c7340033afa324cee40c7",
  "memory.cjs": "569351ee9074a512e785dddbcc679d5193d6ec959cb3fc9d90d7c4c2ca94c68c",
  "peers.cjs": "e65748cafa3d72bf7b3c907dd575fcb6740ce45e1fc7677fdb10913fe93d6aeb",
  "server-identity.cjs": "d3138c38bae46b6823575b69688677531bff3f2140438a7ca09d8a46ae6912da",
  "remote-channel.cjs": "f059a6c597e726a1c8dc7702d56671e27b1de5dbe4c714c0e901711610db95c4",
  "worker.py": "634e23eccb6b785bf3f9382a88b434c6b19ba5c3d86a9cd96c3bf0703ad12e2c",
  "remote-daemon.cjs": "f9b88f3bb35815c749e0ddb0d9810864cddd6ccb7c6279bd599e3a939a593ebf",
  "remote-bootstrap.py": "18089acb6d10d7447339e65a918cbf5332292c6d30189d41c68a868280c4b2ed",
  "nodes.cjs": "6d457003fe856a01e7eeec9bba2ec4a619cb514c9a2b26d98aeb91505f1ee406"
}),
  capabilities:Object.freeze(["node.info", "primary.desktopCatalog", "primary.desktopTaskCreate", "primary.desktopView", "primary.queueEnqueue", "primary.queueResume", "primary.queueStop", "primary.queueWithdraw", "server.status", "workspace.inspect"])
});
// Local release catalogue: exact published byte manifests, not a claimed
// version or an executable bundle supplied by the remote. Deltas below
// reconstruct the full earlier release manifests; fingerprints are exact.
const UPGRADE_219_220_CAPABILITIES=Object.freeze(["maintenance.candidateStage","maintenance.candidateStatus","maintenance.release","maintenance.seal","maintenance.status","node.info","peer.delivery","peer.deliveryReceipt","peer.desktopActivate","peer.desktopAuthorize","peer.desktopGet","peer.desktopOffer","peer.desktopOutbox","peer.desktopRevoke","peer.desktopRoutes","primary.desktopCatalog","primary.desktopTaskCreate","primary.desktopView","primary.queueEnqueue","primary.queueResume","primary.queueStop","primary.queueWithdraw","primary.taskStateHistory","server.status","workspace.inspect"]);
const PRIOR_219=Object.freeze({
  version:"2.0.19",sourceRevision:"f63730d58b477d97e971bc958d40fba061210755",
  runtime:"398eaf8ffb9d3d65b7d3b63b3d3c375a90d14a73a2a59e58ab98d24507cb1198",
  manifest:Object.freeze({...PRIOR_218.manifest,
    "backend.cjs":"de9191f99a3dac0181e3ada63781cdeb8a8035a07eb43017d9fa63b88ede316c",
    "cli.cjs":"e71707a1ec28da796a88e285ca4801f0fc052d4017ccd98de1b92153f9b2af7e",
    "daemon.cjs":"5aaeea9f94bd74be15928f19239fd23a18475298a15c958eaf9bc8df9c6b8abd",
    "peers.cjs":"9a59b96eee7a13f54ef091ff0c1c57a4ab8060100cced392b3b172b2cf4293f9",
    "remote-channel.cjs":"3f6297647cc925391021d132517bbebafb5dfeeb6cd259fe5a12b5c0041b5fd3",
    "remote-daemon.cjs":"0b2701421ab642c5926519ac9125f0e38d22542926546592dac7ab42bf848d90",
    "server-identity.cjs":"c410bad41c2a941f4393dbb9c1409dd273a4a7f6135db517c661fe0917332ff1",
    "service.cjs":"5efefa640c7ef82bdceaaa786617906bca0b08e80e8be0c56102b4ef7488b2ff"
  }),
  capabilities:UPGRADE_219_220_CAPABILITIES
});
const PRIOR_220=Object.freeze({
  version:"2.0.20",sourceRevision:"f1cd9cf34c26e5388ae241cf0ac2bbdd2ab1aa02",
  runtime:"d796416730e22bb434c120e93f3ffa8bdcff3a2cb75c1f9bbcba469a4a0aefd8",
  manifest:Object.freeze({...PRIOR_219.manifest,
    "daemon-client.cjs":"31d9f28079c0c722f9804bc9ad260d1deefd1977b8155511e12ba8efe4387cc4",
    "daemon.cjs":"17e9d85eb14d6f94b5be8fad2708b43304ee347d9a8eac3e638c087fefba0abb",
    "service.cjs":"228f085d7693d70d87bfc32e9f4b7c85143d0a50913f86feecae0ef034a5d288"
  }),
  capabilities:UPGRADE_219_220_CAPABILITIES
});
// Public v2.0.21-preview.22 tag; only service.cjs changed from 2.0.20.
const PRIOR_221=Object.freeze({
  version:"2.0.21",sourceRevision:"3cc670415e28fec4700f5dc6589136df45fe9603",
  runtime:"71d2e5dce44d7736054bece4fad85bd33890f5c1f1dc4a38589b846d8153f0c8",
  manifest:Object.freeze({...PRIOR_220.manifest,
    "service.cjs":"a1cbfca14b985ea78309d00072b685dee1b0fba54feaa199f162f6bcc3c524d4"
  }),capabilities:UPGRADE_219_220_CAPABILITIES
});
// Public v2.0.22-preview.23 tag c75931d; all sixteen published blobs
// independently verified before extending this exact read-only catalogue.
const PRIOR_222=Object.freeze({
  version:"2.0.22",sourceRevision:"c75931d66e8c469fba3e359abcf010123cc873ea",
  runtime:"f7c2a46cee0650611d6114f6ca8f2e1857eb89dc6f748d5d442ad57e0d731150",
  manifest:Object.freeze({...PRIOR_221.manifest,
    "backend.cjs":"59ce62adad17fc2d3585e954f5ac84f0d76705da31c66f59de623bbd144fea62",
    "remote-channel.cjs":"e9952d8478ba614a15c0c9a0c66ca3886e663a87eaa7eae4a69de569cc871a4f",
    "remote-daemon.cjs":"e9110ab0a3e32134130e19ce329bab3b0c4012433a9684ce570564e9b4ab1dbd",
    "remote-bootstrap.py":"221cd2d55e1e77178dde38d60cc40a355693b49a8a7b6e2dfe534a1a0bb0d3ad"
  }),capabilities:UPGRADE_219_220_CAPABILITIES
});
// Preview 24 shipped the same version with two actual runtime identities.
// SHA-verified published macOS/Linux packages match the canonical tag; the
// actual Windows installer contains CRLF in all sixteen sidecar files. Treat
// both exact manifests separately; never convert or guess installed bytes.
const UPGRADE_223_CAPABILITIES=Object.freeze([...UPGRADE_219_220_CAPABILITIES,"primary.queueMove","primary.queueMutationReceipt"].sort());
const PRIOR_223=Object.freeze({
  version:"2.0.23",sourceRevision:"0548c67d69b4138b20a7b9ae8c3188d16c09b24a",
  runtime:"ebfeebec23e3558cf3279ea9f1dd9865469a5de0fe1aef31c6ea633942304c82",
  packageVariant:"canonical-mac-linux",
  manifest:Object.freeze({
    "backend.cjs":"6b5f8beaf30053734da0fe959884f8584c7444cc4685b82baa70e647bff06e13",
    "bots.cjs":"9449af89354f439ab1692af4239df2f94fa6b68b4014888a0f774cf6e0017b34",
    "cli.cjs":"91265bcdb63d34005006bf38447ad3b60109bbf7d078c6fbdc3ef3890314fa71",
    "daemon.cjs":"17e9d85eb14d6f94b5be8fad2708b43304ee347d9a8eac3e638c087fefba0abb",
    "daemon-client.cjs":"31d9f28079c0c722f9804bc9ad260d1deefd1977b8155511e12ba8efe4387cc4",
    "delegations.cjs":"da83e1662187bb77647425794703e6430ba75fdb7a724104d7313fb078ea53fa",
    "local.cjs":"25271b5174493ad5d648d30479b69d5df4ce04403c70796ceaf1d1bdd38921b9",
    "service.cjs":"561f1c60aed762bc98c3c261375a10b28fbbf124815a9bb39948a31b8e211fcf",
    "memory.cjs":"569351ee9074a512e785dddbcc679d5193d6ec959cb3fc9d90d7c4c2ca94c68c",
    "peers.cjs":"9a59b96eee7a13f54ef091ff0c1c57a4ab8060100cced392b3b172b2cf4293f9",
    "server-identity.cjs":"744485569ade8e4d7d3782aca583567211afbd9054a827f6bc4f2f394331abd7",
    "remote-channel.cjs":"fa0487c9324039166ab530fddac571290c0924c22c59f85171fc32c4b1010baa",
    "worker.py":"634e23eccb6b785bf3f9382a88b434c6b19ba5c3d86a9cd96c3bf0703ad12e2c",
    "remote-daemon.cjs":"ac000871c7ffdacbd9841fca9fca7768a8d92a7f08ad3cf556adac191e8cf2e8",
    "remote-bootstrap.py":"6ee6f14a5e1334680c64d9318e8c10d74cec813afd65b85ccfe9fae2aeb4e454",
    "nodes.cjs":"6d457003fe856a01e7eeec9bba2ec4a619cb514c9a2b26d98aeb91505f1ee406",
  }),capabilities:UPGRADE_223_CAPABILITIES
});
const PRIOR_223_WINDOWS=Object.freeze({
  version:"2.0.23",sourceRevision:"0548c67d69b4138b20a7b9ae8c3188d16c09b24a",
  runtime:"2cd24b88b409b0b60dc366d7e6792d7823899a4bcc952020dd702a150ebc4511",
  packageVariant:"windows-crlf",packageSha256:"87777ae9203cf64b3a9d4f57228c29304fed9dfa02f477470bd00e3fcc523575",
  manifest:Object.freeze({
    "backend.cjs":"173ceccf25fd0e87b2bcd943c3c8bbcc0b154afd87c8f22dfe44af8f5aae062d",
    "bots.cjs":"b4464dbe682dc2ae7036cb1f2afdc411768659114274c0097c7793a6ed01933e",
    "cli.cjs":"4e228da384d887a1fbfbc84425afe38c7ff243a5b862e977fe843779e7ba2fbe",
    "daemon.cjs":"31ed4e16c350a4ea55b7f970bedab3a15197ef904fff51fc304e84c97c0799cb",
    "daemon-client.cjs":"9b032a24c9d9c6be67990567b927f5dfb7524c30ee614f3e9c873575bd818644",
    "delegations.cjs":"3399832e06d8a3e832ab97c1144219c68e40d221d71a2faf13383bcd003511c3",
    "local.cjs":"840b451de6d49ae5ce31bf9f17f155bf37792cacf00f11b34001211110b34bae",
    "service.cjs":"25e395f7a2905430a08f51e7e03c2eb76f7ec3520101d3ac7c5c75c4604f4699",
    "memory.cjs":"c49f7326e5017f9ebbbaebaedb8b46bcb6ab55fdcdc6e04bef457fbd7d9b0e32",
    "peers.cjs":"93024bfa96a2b66707bf025a0fdbf8daa86a42f48877e20b255333f7291ad8b7",
    "server-identity.cjs":"3a36ca0e339522f759122f5391f079b1cea7ddb661c3f8f437796a20e12d60a9",
    "remote-channel.cjs":"02ca1505e08030c429dbc9dc78ff4670178d831793a99886c959ffa1a2397523",
    "worker.py":"214e0da4598608b234e8adf35e70000e00ebe35de989a382eeaa9d57697368a8",
    "remote-daemon.cjs":"92977722a92e02d21104aed04f3e03ca3362a7660b6d4fcdd8c19ddedaa9d7d6",
    "remote-bootstrap.py":"a9ce23a22ebdd067855e0d0273100dc3ac5b87c01a3e4929d8885d67a5921d8a",
    "nodes.cjs":"5765485c11649dbdf3df1f8bd9844287a2cc2b55bc4f1168e5f62063b2b2917e",
  }),capabilities:UPGRADE_223_CAPABILITIES
});
// Preview25 all three actual published packages match the exact tag bytes.
const PRIOR_224=Object.freeze({version:"2.0.24",sourceRevision:"7643d5c6b1e2470007bf7be2e7e2ee8d2c5ee21d",
  runtime:"ce459cff3ca4e9f67d596a4320a4a8e39a4ee1a4a505ee3d07ae0306e5b78fdc",capabilities:UPGRADE_223_CAPABILITIES,
  manifest:Object.freeze({...PRIOR_223.manifest,"remote-daemon.cjs":"93719980ee3e5671cd7c9b00d38c3ab624c57bea0980bd258a0574293ce59946"})});
// Official Preview26 and Preview27 share all sixteen runtime bytes on
// every published platform. Runtime identity cannot identify the installed
// desktop release. Recommend the newest byte-identical client (Preview27),
// and report both matching versions rather than guess which was installed.
// Preview28 has a separate exact manifest and 31 historical capabilities.
// Evidence: nine published packages, SHA256SUMS and tagged Git byte checks
// in checks/preview26-28-runtime-proof.json; no downloaded runtime executed.
const UPGRADE_226_CAPABILITIES=Object.freeze(["maintenance.candidateStage", "maintenance.candidateStatus", "maintenance.release", "maintenance.seal", "maintenance.status", "node.info", "peer.delivery", "peer.deliveryReceipt", "peer.desktopActivate", "peer.desktopAuthorize", "peer.desktopGet", "peer.desktopOffer", "peer.desktopOutbox", "peer.desktopRevoke", "peer.desktopRoutes", "primary.desktopCatalog", "primary.desktopTaskCreate", "primary.desktopView", "primary.queueDelete", "primary.queueEdit", "primary.queueEnqueue", "primary.queueMove", "primary.queueMutationReceipt", "primary.queueResume", "primary.queueStop", "primary.queueWithdraw", "primary.taskStateHistory", "server.status", "workspace.inspect"]);
const PRIOR_226=Object.freeze({version:"2.0.26",sourceRevision:"45a0b9690408db37e8cb6c2834693e538dd48037",
  matchingVersions:Object.freeze(["2.0.25","2.0.26"]),
  matchingSourceRevisions:Object.freeze(["915232bd8b9db4626275c46454b3e68dc3b83788","45a0b9690408db37e8cb6c2834693e538dd48037"]),
  runtime:"408511aad8cd1e2317ce06cc3b991019fd94be3f526a479c398c50c68e7d0fc2",capabilities:UPGRADE_226_CAPABILITIES,
  manifest:Object.freeze({...PRIOR_224.manifest,
    "backend.cjs":"476bad05df33a81de96056daf72ea01b1588f13968935a244a3b0ed8d7748e8d",
    "service.cjs":"dcea2b45c83ec9081c10c0cf3dd54bb69626c6562bd4dab23d371d909d9ba321",
    "server-identity.cjs":"46db92edecfe1c5d4cc1136c4c1e500d834a8d1616563aa5122c0cc00e1c9a93",
    "remote-channel.cjs":"17dc4af0c2d2ef667bba00b29f63e03879bfc943bc5f501759e5d5cf2a188766",
    "remote-daemon.cjs":"3a17ee61db46cb35aecc853c3e205e76e45fe04a5a0825aa0c58dba6fc6fd21d"
  })});
const UPGRADE_227_CAPABILITIES=Object.freeze(["maintenance.candidateStage", "maintenance.candidateStatus", "maintenance.release", "maintenance.seal", "maintenance.status", "node.info", "peer.delivery", "peer.deliveryReceipt", "peer.desktopActivate", "peer.desktopAuthorize", "peer.desktopGet", "peer.desktopOffer", "peer.desktopOutbox", "peer.desktopRevoke", "peer.desktopRoutes", "primary.desktopCatalog", "primary.desktopTaskCreate", "primary.desktopView", "primary.queueConflictClose", "primary.queueConflictReceipt", "primary.queueDelete", "primary.queueEdit", "primary.queueEnqueue", "primary.queueMove", "primary.queueMutationReceipt", "primary.queueResume", "primary.queueStop", "primary.queueWithdraw", "primary.taskStateHistory", "server.status", "workspace.inspect"]);
const PRIOR_227=Object.freeze({version:"2.0.27",sourceRevision:"e32e9744c7e0413f3bd0eb5b3e43c1f3ddb8a635",
  runtime:"af6e2396e4d12c164b88fd8483c72fc6baa751dc0b35623b12430a34a4cc5c8c",capabilities:UPGRADE_227_CAPABILITIES,
  byteSizes:Object.freeze({"backend.cjs":44730,"bots.cjs":18736,"cli.cjs":36973,"daemon.cjs":13991,"daemon-client.cjs":11756,"delegations.cjs":6886,"local.cjs":28763,"service.cjs":157201,"memory.cjs":10265,"peers.cjs":36198,"server-identity.cjs":12455,"remote-channel.cjs":33293,"worker.py":27586,"remote-daemon.cjs":45344,"remote-bootstrap.py":33295,"nodes.cjs":9494}),
  manifest:Object.freeze({...PRIOR_226.manifest,
    "backend.cjs":"24da67e5b8f24862b8d5f811deeea1339033aaec2353bd978b753e0e36100755",
    "bots.cjs":"fbf0f37d16f6b423d25164665f83c59a53b5d5e3952f2d9cac0aafeffe08a02b",
    "cli.cjs":"cf48c9eb69f9c0d0bf56baa6b5aca5d4d1e8769bc5c4420dbf1deda08adb6f9a",
    "daemon.cjs":"31750394b48d6ac830c13f68f08705259226aeba7c1e0e4bc02d3c85acc22167",
    "daemon-client.cjs":"887e23c5da66185b6cee0802e6f1c353972d7b8fb788647b28a8fc2c82e53931",
    "delegations.cjs":"daa2d80a082c1ec7c55927c54209585ae03edeecee00a2207d4e968f3b04913f",
    "local.cjs":"7ffe02182527e040447b0227ca8dbd0d871c3fcfb481b05c530e40b7603a6514",
    "service.cjs":"61dab2b94c65537e18b2536277afec849ed282b1fa76cf9c25e242e49589f046",
    "peers.cjs":"6209fefb59669ab8116621c244cd41c9731a73ec5888ca00d87bafc8be5c1e0c",
    "server-identity.cjs":"79cbf2c2f5b7915081de88c4a1328da7d4c475d25557f3d206297e1ae6146b01",
    "remote-channel.cjs":"c10a87cc7a1820318d5e4b6b470bdd5e4568009b571f4a27484c3fc4c0676dc1",
    "worker.py":"f07d0b8ddd6eefcd793a755e6d834801552f8e007f250ed62784fd8f94141da1",
    "remote-daemon.cjs":"a43c9b226487f76c1056f0d961a1e406063064f0b54d3b6421743c1168e4b379",
    "remote-bootstrap.py":"b1d15b7150a48904830b70f0266b172b427483c67ea658338160bc3a88998177"
  })});
const KNOWN_UPGRADE_RELEASES=Object.freeze([PRIOR_218,PRIOR_219,PRIOR_220,PRIOR_221,PRIOR_222,PRIOR_223,PRIOR_223_WINDOWS,PRIOR_224,PRIOR_226,PRIOR_227]);
const knownUpgradeRuntime=runtime=>KNOWN_UPGRADE_RELEASES.find(r=>r.runtime===runtime)||null;

function bundle() {
  const files = Object.fromEntries(
    names.map((name) => [
      name,
      fs.readFileSync(path.join(__dirname, name), "utf8"),
    ]),
  );
  const manifest = Object.fromEntries(
    names.map((name) => [
      name,
      createHash("sha256").update(files[name]).digest("hex"),
    ]),
  );
  return { files, manifest };
}
function runtimeFingerprint(manifest = bundle().manifest) {
  const canonical = Object.keys(manifest)
    .sort()
    .map((name) => [name, manifest[name]]);
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}
// Inactive candidate staging only. Do not execute, promote, replace or
// authorize an upgrade from this receipt. Called under the authoritative
// sealed epoch transaction; no DB or active runtime writes occur here.
const MAX_CANDIDATE_BYTES=350*1024,MAX_RETAINED_CANDIDATES=8;
const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
const candidateHex=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
const revisionHex=s=>typeof s==="string"&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(s);
const candidateKey=s=>typeof s==="string"&&/^[\w.-]{1,160}$/.test(s);
const candidateId=s=>typeof s==="string"&&/^[a-f0-9-]{36}$/.test(s);
const exactKeys=(o,keys)=>!!o&&typeof o==="object"&&!Array.isArray(o)&&
  JSON.stringify(Object.keys(o).sort())===JSON.stringify([...keys].sort());
function privateCandidateDir(dir,create=false){
  if(create){try{fs.mkdirSync(dir,{mode:0o700});}catch(e){if(e.code!=="EEXIST")throw e;}}
  const st=fs.lstatSync(dir);
  if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o777)!==0o700)
    throw Error("Unsafe private candidate directory");
  return st;
}
function syncCandidateDir(dir){const fd=fs.openSync(dir,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW);try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
function candidateFile(dir,name,max){
  const fd=fs.openSync(path.join(dir,name),fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try{
    const st=fs.fstatSync(fd);
    if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o777)!==0o600||st.nlink!==1||st.size>max)
      throw Error("Unsafe staged candidate file");
    const raw=Buffer.alloc(st.size+1);let read=0,n;
    while(read<raw.length&&(n=fs.readSync(fd,raw,read,raw.length-read,null))>0)read+=n;
    if(read!==st.size||fs.fstatSync(fd).size!==st.size)throw Error("Staged candidate changed during verification");
    return raw.subarray(0,read);
  }finally{fs.closeSync(fd);}
}
function writeCandidateFile(dir,name,bytes){
  const fd=fs.openSync(path.join(dir,name),fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
  try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}
function normalizedCandidateManifest(manifest){
  if(!exactKeys(manifest,names)||Object.values(manifest).some(x=>!candidateHex(x)))
    throw Error("Candidate requires the complete fixed runtime file manifest");
  return Object.fromEntries([...names].sort().map(k=>[k,manifest[k]]));
}
function candidateMetadata(data,scope){
  const manifest=normalizedCandidateManifest(data.manifest);
  if(!candidateKey(data.key)||!revisionHex(data.sourceRevision)||!candidateHex(data.candidateRuntime)||
      runtimeFingerprint(manifest)!==data.candidateRuntime||data.candidateRuntime===scope.runtime)
    throw Error("Candidate manifest/runtime, declared source revision or durable intent mismatch");
  return {version:1,epochId:scope.epochId,nodeId:scope.nodeId,runtime:scope.runtime,
    serverFingerprint:scope.serverFingerprint,key:data.key,sourceRevision:data.sourceRevision,
    candidateRuntime:data.candidateRuntime,manifest};
}
function candidateReport(meta){
  return {state:"validated-inactive",...meta,executed:false,upgradeSupported:false,quiescenceVerified:false};
}
function checkCandidate(dir,scope,expected){
  privateCandidateDir(dir);
  if(!exactKeys(Object.fromEntries(fs.readdirSync(dir).map(k=>[k,1])),[...names,"candidate.json"]))
    throw Error("Staged candidate file inventory mismatch");
  const raw=JSON.parse(candidateFile(dir,"candidate.json",16*1024).toString("utf8"));
  const meta=candidateMetadata(raw,scope);
  if(!exactKeys(raw,Object.keys(meta))||JSON.stringify(raw)!==JSON.stringify(meta)||
    (expected&&JSON.stringify(expected)!==JSON.stringify(meta)))
    throw Error("Staged candidate metadata/epoch/intent mismatch; retain for inspection");
  let total=0;
  for(const name of names){
    const bytes=candidateFile(dir,name,MAX_CANDIDATE_BYTES);total+=bytes.length;
    if(total>MAX_CANDIDATE_BYTES||sha256(bytes)!==meta.manifest[name])
      throw Error("Staged candidate checksum/size mismatch; retain for inspection");
  }
  return candidateReport(meta);
}
function stagedCandidate(method,data,scope,serviceDir){
  if(process.platform!=="linux")throw Error("Candidate staging is supported only on current Linux SSH Server");
  if(!candidateId(scope.epochId)||!candidateId(scope.nodeId)||!candidateHex(scope.runtime)||!candidateHex(scope.serverFingerprint))
    throw Error("Invalid exact candidate scope");
  const base=path.dirname(path.resolve(serviceDir));
  privateCandidateDir(base);
  const root=path.join(base,"maintenance-candidates"),final=path.join(root,scope.epochId),marker=scope.epochId+".intent.json";
  const exists=p=>{try{fs.lstatSync(p);return true;}catch(e){if(e.code==="ENOENT")return false;throw e;}};
  if(!exists(root)&&method==="maintenance.candidateStatus")return {state:"absent",...scope,upgradeSupported:false,quiescenceVerified:false};
  privateCandidateDir(root,method==="maintenance.candidateStage");
  const entries=fs.readdirSync(root);
  const present=()=>exists(final)||exists(path.join(root,marker));
  function committed(expected){
    // The separate, immutable intent receipt is written only after the
    // complete inactive directory was validated and fsynced. A crash or
    // missing half is unconfirmed, not permission to overwrite/recreate.
    if(!exists(final)||!exists(path.join(root,marker)))
      throw Error("Incomplete inactive candidate intent/stage retained; reconcile explicitly");
    const report=checkCandidate(final,scope,expected);
    const meta=candidateMetadata(report,scope);
    const markerBytes=candidateFile(root,marker,16*1024);
    if(!markerBytes.equals(Buffer.from(JSON.stringify(meta))))
      throw Error("Inactive candidate durable intent checksum mismatch; retain for inspection");
    return report;
  }
  if(method==="maintenance.candidateStatus")
    return present()?committed():{state:"absent",...scope,upgradeSupported:false,quiescenceVerified:false};
  if(method!=="maintenance.candidateStage")throw Error("Unsupported candidate operation");
  const meta=candidateMetadata(data,scope);
  if(!exactKeys(data.files,names)||Object.values(data.files).some(v=>typeof v!=="string"))
    throw Error("Candidate file inventory mismatch");
  let total=0;
  const payload={};
  for(const name of names){
    const text=data.files[name],bytes=Buffer.from(text,"utf8");
    if(bytes.toString("utf8")!==text)throw Error("Candidate requires exact valid UTF-8 bytes");
    total+=bytes.length;if(total>MAX_CANDIDATE_BYTES)throw Error("Candidate exceeds bounded bundle size");
    payload[name]=bytes;
  }
  // Exact replay checks the incoming bytes as well as the committed directory.
  if(present()){
    if(names.some(k=>sha256(payload[k])!==meta.manifest[k]))throw Error("Candidate replay checksum mismatch");
    return committed(meta);
  }
  if(entries.some(n=>!candidateId(n)&&!candidateId(n.replace(/\.intent\.json$/,"")))||
     new Set(entries.map(n=>n.replace(/\.intent\.json$/,""))).size>=MAX_RETAINED_CANDIDATES)
    throw Error("Retained or interrupted candidate staging requires explicit inspection; no cleanup");
  // Exclusive mkdir cannot replace even an empty pre-existing directory.
  // Readers share the DB admission lock, and the metadata commit marker is
  // written last. Crash-interrupted directories are retained and fail check.
  fs.mkdirSync(final,{mode:0o700});
  const stage=final,st=privateCandidateDir(stage);
  let published=false;
  try{
    for(const name of names){
      if(sha256(payload[name])!==meta.manifest[name])throw Error("Candidate file checksum mismatch: "+name);
      writeCandidateFile(stage,name,payload[name]);
    }
    writeCandidateFile(stage,"candidate.json",Buffer.from(JSON.stringify(meta)));
    published=true;
    checkCandidate(stage,scope,meta);
    syncCandidateDir(stage);syncCandidateDir(root);
    writeCandidateFile(root,marker,Buffer.from(JSON.stringify(meta)));
    syncCandidateDir(root);
    return committed(meta);
  }catch(error){
    // Only our own private, unpromoted temporary stage is disposable.
    // A committed directory or an uncertain/external path is never removed.
    if(!published&&exists(stage)){
      const now=fs.lstatSync(stage);
      if(now.dev===st.dev&&now.ino===st.ino&&now.isDirectory()){
        fs.rmSync(stage,{recursive:true,force:false});syncCandidateDir(root);
      }
    }
    if(published)throw Object.assign(Error("Candidate staging may be committed; inspect exact epoch and intent"),{uncertain:true});
    throw error;
  }
}
// Inactive transfer storage primitive. No current channel/CLI/service dispatch
// uses this primitive until the separate enrolled signed generation + owner
// DB admission gate is implemented and reviewed. No code executes or switches;
// the existing single-frame legacy candidate limit above is unchanged.
// Keep it in this runtime file to preserve existing fixed file inventory.
const transferStore=(()=>{
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const CHUNK=32768,MAX=1048576,RETAIN=8;
const CAPABILITIES=Object.freeze(['maintenance.transferBegin','maintenance.transferChunk','maintenance.transferFinish','maintenance.transferStatus']);
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),keys=(a,b)=>!!a&&typeof a==='object'&&!Array.isArray(a)&&same(Object.keys(a).sort(),[...b].sort());
const fail=x=>{throw Error(x)};
function dir(p){const st=fs.lstatSync(p);if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o777)!==0o700)fail('Unsafe private transfer directory');}
function exists(p){try{fs.lstatSync(p);return true}catch(e){if(e.code==='ENOENT')return false;throw e}}
function sync(p){const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW);try{fs.fsyncSync(fd)}finally{fs.closeSync(fd)}}
function read(p,max,links=1){const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);try{const st=fs.fstatSync(fd);if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o777)!==0o600||st.nlink!==links||st.size>max)fail('Unsafe transfer file');const b=Buffer.alloc(st.size+1);let n=0,k;while(n<b.length&&(k=fs.readSync(fd,b,n,b.length-n,null))>0)n+=k;const after=fs.fstatSync(fd);if(n!==st.size||after.size!==st.size||after.nlink!==links)fail('Transfer file changed');return b.subarray(0,n)}finally{fs.closeSync(fd)}}
// Only called inside shared owner DB transaction. Deterministic pending inode
// can reconcile exact replay only; incomplete/tampered bytes stay retained.
function immutable(d,name,bytes){
  const p=path.join(d,name),tmp=p+'.pending';dir(d);
  if(exists(p)){
    if(exists(tmp)){
      const a=fs.lstatSync(p),b=fs.lstatSync(tmp);if(a.dev!==b.dev||a.ino!==b.ino||a.nlink!==2||!read(p,bytes.length,2).equals(bytes)||!read(tmp,bytes.length,2).equals(bytes))fail('Unconfirmed pending/final pair; retain');
      fs.unlinkSync(tmp);sync(d);
    }
    if(!read(p,bytes.length).equals(bytes))fail('Immutable receipt bytes changed');return;
  }
  if(exists(tmp)){if(!read(tmp,bytes.length).equals(bytes))fail('Partial or changed pending chunk retained')}
  else {const fd=fs.openSync(tmp,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd)}finally{fs.closeSync(fd)};sync(d)}
  fs.linkSync(tmp,p);sync(d);
  fs.unlinkSync(tmp);sync(d);if(!read(p,bytes.length).equals(bytes))fail('Immutable publish changed');
}
function validateScope(scope){
  if(!keys(scope,['nodeId','runtime','serverFingerprint','generation','epochId'])||!uuid(scope.nodeId)||!uuid(scope.epochId)||!hex(scope.runtime)||!hex(scope.serverFingerprint)||!hex(scope.generation))fail('Invalid enrolled transfer scope');
}
function normalized(input,scope,names){
  validateScope(scope);
  if(!keys(input,['key','sourceRevision','candidateRuntime','files'])||typeof input.key!=='string'||!/^[\w.-]{1,160}$/.test(input.key)||!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(input.sourceRevision)||!hex(input.candidateRuntime)||input.candidateRuntime===scope.runtime||!keys(input.files,names))fail('Invalid transfer intent');
  let total=0,count=0;const files={};
  for(const name of [...names].sort()){
    if(!/^[a-z][a-z0-9.-]{1,80}$/.test(name)||name.includes('..'))fail('Fixed filename invalid');
    const f=input.files[name];if(!keys(f,['size','sha256','chunks'])||!Number.isSafeInteger(f.size)||f.size<0||f.size>MAX||!hex(f.sha256)||!Array.isArray(f.chunks)||f.chunks.length!==Math.ceil(f.size/CHUNK)||!f.chunks.every(hex))fail('Invalid expected file/chunk lengths or hashes');
    total+=f.size;count+=f.chunks.length;if(total>MAX||count>Math.ceil(MAX/CHUNK)+names.length)fail('Transfer quota exceeded');
    files[name]={size:f.size,sha256:f.sha256,chunks:[...f.chunks]};
  }
  const digest=hash(JSON.stringify(Object.entries(files).map(([k,v])=>[k,v.sha256])));if(digest!==input.candidateRuntime)fail('Candidate runtime digest mismatch');
  return {version:1,scope:{nodeId:scope.nodeId,runtime:scope.runtime,serverFingerprint:scope.serverFingerprint,generation:scope.generation,epochId:scope.epochId},key:input.key,sourceRevision:input.sourceRevision,candidateRuntime:digest,files};
}
function actual(root,scope,names,method,data){
  validateScope(scope);
  dir(root);const stage=path.join(root,scope.epochId);const before=fs.readdirSync(root);if(before.some(n=>!uuid(n))||before.length>RETAIN)fail('Unknown retained transfer inventory');
  // Retained intent count alone is not a byte quota if an unexplained
  // directory has appeared. Check every inert inventory, refuse foreign
  // names, links, oversized material and unexplained contents, never erase.
  for(const entry of before){
    const d=path.join(root,entry);dir(d);
    const seen=new Set();let retainedBytes=0;
    const audit=(parent,name,max)=>{
      const f=path.join(parent,name),st=fs.lstatSync(f);
      if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o777)!==0o600||st.size>max||![1,2].includes(st.nlink))
        fail("Unsafe retained transfer file");
      if(st.nlink===2){
        const twin=path.join(parent,name.endsWith(".pending")?name.slice(0,-8):name+".pending");
        if(!exists(twin))fail("Unknown retained transfer link");
        const other=fs.lstatSync(twin);
        if(other.dev!==st.dev||other.ino!==st.ino||other.nlink!==2)fail("Unknown retained transfer link");
      }
      const inode=st.dev+":"+st.ino;if(!seen.has(inode)){seen.add(inode);retainedBytes+=st.size;}
    };
    const list=fs.readdirSync(d);
    if(list.length>2*(Math.ceil(MAX/CHUNK)+names.length)+5)fail("Unknown retained transfer inventory");
    for(const name of list){
      if(name==="inactive"){
        const inactive=path.join(d,name);dir(inactive);
        const list=fs.readdirSync(inactive);
        if(list.length>2*names.length)fail("Unknown retained inactive inventory");
        for(const f of list){
          if(!names.includes(f.endsWith(".pending")?f.slice(0,-8):f))fail("Unknown retained inactive file");
          audit(inactive,f,MAX);
        }
      }else if(/^f(?:0|[1-9][0-9]*)-p(?:0|[1-9][0-9]*)\.chunk(?:\.pending)?$/.test(name))audit(d,name,CHUNK);
      else if(/^intent\.json(?:\.pending)?$/.test(name))audit(d,name,32768);
      else if(/^verified\.json(?:\.pending)?$/.test(name))audit(d,name,8192);
      else fail("Unknown retained transfer file");
    }
    if(retainedBytes>2*MAX+32768+8192)fail("Retained transfer byte quota exceeded");
  }
  const manifestPath=path.join(stage,'intent.json');
  const report=(record,state,chunks)=>({state,nonce:record.nonce,intentDigest:record.intentDigest,candidateRuntime:record.meta.candidateRuntime,chunks,executed:false,quiescenceVerified:false,upgradeSupported:false});
  if(method==='maintenance.transferBegin'){
    const meta=normalized(data,scope,names),intentDigest=hash(JSON.stringify(meta));
    if(!exists(stage)) {if(before.length>=RETAIN)fail('Retained intent quota');fs.mkdirSync(stage,{mode:0o700});sync(root);const record={meta,intentDigest,nonce:crypto.randomBytes(32).toString('hex')};immutable(stage,'intent.json',Buffer.from(JSON.stringify(record)));return report(record,'receiving',[])}
    dir(stage);if(!exists(manifestPath))fail('Interrupted begin retained');
    const current=load();if(!same(current.meta,meta)||current.intentDigest!==intentDigest)fail('Existing intent cannot be replaced');return status(current);
  }
  function load(){dir(stage);const r=JSON.parse(read(manifestPath,32768).toString('utf8'));if(!keys(r,['meta','intentDigest','nonce'])||!hex(r.nonce)||hash(JSON.stringify(r.meta))!==r.intentDigest||!same(r.meta,normalized({key:r.meta.key,sourceRevision:r.meta.sourceRevision,candidateRuntime:r.meta.candidateRuntime,files:r.meta.files},scope,names)))fail('Intent tamper or scope mismatch');return r}
  const r=load();
  if(!data||data.nonce!==r.nonce||data.intentDigest!==r.intentDigest)fail('Exact transfer nonce and intent digest required');
  function chunkName(index,part){return `f${index}-p${part}.chunk`}
  function descriptors(record){return Object.entries(record.meta.files).flatMap(([name,f],index)=>f.chunks.map((digest,part)=>({name,index,part,digest,size:Math.min(CHUNK,f.size-part*CHUNK),file:chunkName(index,part)})))}
  function scan(record,allowPending=false){
    const ds=descriptors(record),known=['intent.json','inactive','verified.json','verified.json.pending',...ds.flatMap(x=>[x.file,x.file+'.pending'])];
    const inventory=fs.readdirSync(stage);if(inventory.some(n=>!known.includes(n)))fail('Unexpected transfer file retained');
    const result=[];let pending=false;
    for(const x of ds){const p=path.join(stage,x.file),temp=p+'.pending';if(exists(temp)){pending=true;if(!allowPending)continue;else continue}if(exists(p)){const bytes=read(p,x.size);if(bytes.length!==x.size||hash(bytes)!==x.digest)fail('Committed chunk tamper');result.push([x.index,x.part,x.digest])}}
    return {result,pending,total:ds.length};
  }
  function status(record){const c=scan(record);if(exists(path.join(stage,'verified.json.pending')))return report(record,'unconfirmed',c.result);if(exists(path.join(stage,'verified.json'))){if(c.pending||c.result.length!==c.total)fail('Verified candidate chunk inventory changed');verifyInactive(record);return report(record,'verified-inactive',c.result)}return report(record,c.pending||exists(path.join(stage,'inactive'))?'unconfirmed':'receiving',c.result)}
  function receiptBytes(record){return Buffer.from(JSON.stringify({intentDigest:record.intentDigest,nonce:record.nonce,candidateRuntime:record.meta.candidateRuntime}))}
  function validateInactiveFiles(record){const inactive=path.join(stage,'inactive');dir(inactive);if(!same(fs.readdirSync(inactive).sort(),Object.keys(record.meta.files).sort()))fail('Inactive file inventory mismatch');for(const [name,f] of Object.entries(record.meta.files)){const b=read(path.join(inactive,name),f.size);if(b.length!==f.size||hash(b)!==f.sha256)fail('Inactive digest/length mismatch')}}
  function verifyInactive(record){validateInactiveFiles(record);if(!read(path.join(stage,'verified.json'),8192).equals(receiptBytes(record)))fail('Inactive receipt mismatch')}
  if(method==='maintenance.transferStatus'){if(!keys(data,['nonce','intentDigest']))fail('Unexpected status field');return status(r)}
  if(method==='maintenance.transferChunk'){
    if(!keys(data,['nonce','intentDigest','index','offset','digest','bytes'])||!Number.isSafeInteger(data.index)||!Number.isSafeInteger(data.offset)||data.offset<0||data.offset%CHUNK!==0||typeof data.bytes!=='string'||data.bytes.length>Math.ceil(CHUNK/3)*4)fail('Invalid bounded chunk request');
    const x=descriptors(r).find(d=>d.index===data.index&&d.part===data.offset/CHUNK);if(!x||data.digest!==x.digest)fail('Wrong file, offset or digest');
    const b=Buffer.from(data.bytes,'base64');if(b.toString('base64')!==data.bytes||b.length!==x.size||hash(b)!==x.digest)fail('Chunk canonical bytes/size/digest mismatch');
    if(exists(path.join(stage,'verified.json.pending')))fail('Finish receipt unconfirmed; retry exact finish');
    if(exists(path.join(stage,'verified.json'))){status(r);if(!read(path.join(stage,x.file),x.size).equals(b))fail('Changed committed chunk');return report(r,'verified-inactive',[[x.index,x.part,x.digest]])}
    scan(r,true);immutable(stage,x.file,b);return report(r,'receiving',[[x.index,x.part,x.digest]]);
  }
  if(method==='maintenance.transferFinish'){
    if(!keys(data,['nonce','intentDigest']))fail('Unexpected finish field');const c=scan(r);if(c.pending||c.result.length!==c.total)fail('Transfer incomplete or unconfirmed');
    if(exists(path.join(stage,'verified.json.pending'))){validateInactiveFiles(r);immutable(stage,'verified.json',receiptBytes(r));verifyInactive(r);return report(r,'verified-inactive',c.result)}
    if(exists(path.join(stage,'verified.json'))){verifyInactive(r);return report(r,'verified-inactive',c.result)}
    const inactive=path.join(stage,'inactive');if(!exists(inactive)){fs.mkdirSync(inactive,{mode:0o700});sync(stage)}dir(inactive);
    const files=Object.entries(r.meta.files);if(fs.readdirSync(inactive).some(n=>!files.some(([name])=>n===name||n===name+'.pending')))fail('Unexpected inactive file retained');
    for(const [index,[name,f]] of files.entries()){
      const parts=f.chunks.map((_,part)=>read(path.join(stage,chunkName(index,part)),CHUNK));const b=Buffer.concat(parts);if(b.length!==f.size||hash(b)!==f.sha256||!Buffer.from(b.toString('utf8'),'utf8').equals(b))fail('Whole file byte/digest/UTF8 mismatch');immutable(inactive,name,b);
    }
    immutable(stage,'verified.json',receiptBytes(r));
    verifyInactive(r);return report(r,'verified-inactive',c.result);
  }
  fail('Unsupported transfer method; no fallback');
}
return {CAPABILITIES,validateScope,normalized,actual};
})();
const transferEnrollmentPath=serviceDir=>path.join(path.dirname(path.resolve(serviceDir)),"maintenance-enrollment-v2");
function enrolledTransfer(scope,serviceDir,leaseFD){
  const dir=transferEnrollmentPath(serviceDir);privateCandidateDir(path.dirname(dir));privateCandidateDir(dir);
  const names=fs.readdirSync(dir).sort();
  if(!exactKeys(Object.fromEntries(names.map(k=>[k,1])),["generation.json","admission.lock"]))throw Error("Invalid transfer enrollment inventory");
  const expected={protocol:2,nodeId:scope.nodeId,runtime:scope.runtime,serverFingerprint:scope.serverFingerprint,generation:scope.generation};
  const marker=candidateFile(dir,"generation.json",4096);
  if(!marker.equals(Buffer.from(JSON.stringify(expected))))throw Error("Transfer enrollment generation mismatch");
  const lock=fs.lstatSync(path.join(dir,"admission.lock"));
  if(!lock.isFile()||lock.uid!==process.getuid()||(lock.mode&0o777)!==0o600||lock.nlink!==1||lock.size!==0)throw Error("Unsafe transfer lease");
  if(leaseFD!==undefined){
    const held=fs.fstatSync(leaseFD);
    if(held.dev!==lock.dev||held.ino!==lock.ino||held.nlink!==1)throw Error("Transfer lifetime lease changed");
  }
  return expected;
}
function enrollTransfer(scope,serviceDir){
  if(process.platform!=="linux")throw Error("Transfer enrollment is Linux-only");
  const dir=transferEnrollmentPath(serviceDir);privateCandidateDir(path.dirname(dir));
  try{fs.mkdirSync(dir,{mode:0o700});}
  catch(e){if(e.code!=="EEXIST")throw e;return enrolledTransfer(scope,serviceDir);}
  // Any interrupted enrollment stays retained and cannot be guessed/recreated.
  writeCandidateFile(dir,"admission.lock",Buffer.alloc(0));
  writeCandidateFile(dir,"generation.json",Buffer.from(JSON.stringify({protocol:2,nodeId:scope.nodeId,runtime:scope.runtime,
    serverFingerprint:scope.serverFingerprint,generation:scope.generation})));
  syncCandidateDir(dir);syncCandidateDir(path.dirname(dir));
  return enrolledTransfer(scope,serviceDir);
}
function stagedTransfer(method,data,scope,serviceDir){
  if(process.platform!=="linux")throw Error("Inactive transfer storage is Linux-only");
  if(!transferStore.CAPABILITIES.includes(method))throw Error("Unsupported inactive transfer operation");
  transferStore.validateScope(scope);
  // Validate the complete intent before creating even the private storage root.
  if(method==="maintenance.transferBegin")transferStore.normalized(data,scope,names);
  const base=path.dirname(path.resolve(serviceDir)),root=path.join(base,"maintenance-transfers-v1");
  privateCandidateDir(base);
  privateCandidateDir(root,method==="maintenance.transferBegin");
  return transferStore.actual(root,scope,names,method,data);
}

function exchange(target, port, payload) {
  const script = fs.readFileSync(
    path.join(__dirname, "remote-bootstrap.py"),
    "utf8",
  );
  const [bin, args] = command({ target, port, root: "." }, true, [
    "python3",
    "-c",
    script,
  ], true);
  args[args.indexOf("-tt")] = "-T";
  return new Promise((resolve, reject) => {
    const child = execFile(
      bin,
      args,
      {
        timeout: payload.method==="reset-unpaired"?120000:payload.method==="upgrade"?105000:35000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error)
          return reject(
            Error(
              "SSH daemon transport failed: " +
                (stderr.trim() || error.message),
            ),
          );
        try {
          const result = JSON.parse(stdout);
          if (result.error) {
            const error = Error(result.error);
            error.known = result.uncertain !== true;
            return reject(error);
          }
          if (!result.value) throw Error("No confirmed remote response");
          resolve(result.value);
        } catch (error) {
          reject(Error("Invalid SSH daemon response: " + error.message));
        }
      },
    );
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(payload));
  });
}
async function remoteService(method, target, port, expectedInstallNode = undefined) {
  if (!target) throw Error("SSH target is required");
  if (!["start", "status", "stop"].includes(method))
    throw Error("Unsupported remote service method");
  const { files, manifest } = bundle();
  // Repeat connects send only the manifest, not the executable bundle.
  if (method === "start") {
    const installGuard=expectedInstallNode===undefined?{}:{expectedInstallNode};
    const probe = await exchange(target, port, { method: "probe", manifest, ...installGuard });
    return exchange(target, port, {
      method,
      manifest,
      ...installGuard,
      ...(!probe.installed ? { files } : {}),
    });
  }
  return exchange(target, port, { method, manifest });
}
async function inspectInstalledRuntime(target,port,nodeId){
  // This observation is deliberately not authenticated by the Uwa key. Use
  // only to select a local exact release; never as evidence of health/trust.
  const {files,manifest}=bundle();
  const request={manifest,expectedNode:nodeId};
  let value;
  try{value=await exchange(target,port,{method:"inspect-installed",...request});}
  catch(error){
    // Preserve the 400 KiB generic scan. Only independently fixed local
    // manifests may use the existing bounded exact-read path. Preview28 is
    // larger (526966 bytes), so the exact published size vector and manifest
    // are necessary; never use remote-supplied sizes or widen generic scans.
    if(error.known!==true||error.message!=="Installed runtime exceeds bounded discovery size")throw error;
    const exactCandidates=[{manifest,runtime:runtimeFingerprint(manifest),
      byteSizes:Object.fromEntries(names.map(n=>[n,Buffer.byteLength(files[n])]))},
      ...KNOWN_UPGRADE_RELEASES.filter(r=>r.byteSizes)];
    let mismatch;
    for(const candidate of exactCandidates){
      const expectedSizes=candidate.byteSizes,total=Object.values(expectedSizes).reduce((sum,n)=>sum+n,0);
      if(total<=400*1024||total>1024*1024)continue;
      try{
        value=await exchange(target,port,{method:"inspect-current",manifest:candidate.manifest,expectedNode:nodeId,expectedSizes});
      }catch(e){
        if(e.known===true&&["Installed runtime does not match exact current sizes","Installed runtime does not match exact current manifest"].includes(e.message)){
          mismatch ||= e;continue;
        }
        throw e;
      }
      if(value?.state==="observed"&&value.runtime!==candidate.runtime)
        throw Error("Installed runtime does not match the exact local manifest");
      break;
    }
    // No larger unfamiliar digest is learned. A bounded exact match was not
    // possible, so ordinary application and upgrade authentication stay closed.
    if(!value)throw mismatch||error;
  }
  if(value?.nodeId!==nodeId||!["observed","missing","unknown-inventory","interrupted"].includes(value.state)||
     (value.state==="observed"?!candidateHex(value.runtime):Object.hasOwn(value,"runtime")))
    throw Error("Invalid installed runtime observation");
  return value;
}
// Read-only discovery for never-paired endpoints. The only reset-capable
// historical release currently audited for its offline admission fence is
// exact Preview 19; other known releases still get their matching client.
async function unpairedResetReview(target,port,nodeId,runtime){
  const old=knownUpgradeRuntime(runtime);
  if(old!==PRIOR_218)return {eligible:false,reason:"unverified-reset-fence",blockers:["此运行时尚未核验离线重置准入栅栏"]};
  const {manifest}=bundle();
  const value=await exchange(target,port,{method:"inspect-unpaired-reset",manifest,expectedNode:nodeId,
    oldRuntime:old.runtime,oldManifest:old.manifest});
  if(value?.nodeId!==nodeId||value.oldRuntime!==old.runtime||typeof value.eligible!=="boolean"||
     !Array.isArray(value.blockers)||value.blockers.some(x=>typeof x!=="string")||
     (value.eligible&&(!candidateHex(value.reviewToken)||value.blockers.length!==0)))
    throw Error("Invalid unpaired reset review");
  return value;
}
async function resetUnpaired(target,port,nodeId,runtime,reviewToken){
  const old=knownUpgradeRuntime(runtime);
  if(old!==PRIOR_218||!candidateHex(reviewToken))throw Error("Exact reviewed Preview 19 reset required");
  const {files,manifest}=bundle();
  const value=await exchange(target,port,{method:"reset-unpaired",manifest,files,expectedNode:nodeId,
    oldRuntime:old.runtime,oldManifest:old.manifest,reviewToken,authorized:true,confirmedBackup:true,confirmedIdentityReset:true});
  if(value?.state!=="reset-complete"||value.oldNodeId!==nodeId||value.nodeId===nodeId||
     !/^[a-f0-9-]{36}$/.test(value.nodeId||"")||value.runtime!==runtimeFingerprint(manifest)||
     !candidateHex(value.fingerprint)||typeof value.publicKey!=="string"||
     typeof value.backupPath!=="string"||!value.backupPath.startsWith("/")||value.serviceStarted!==false)
    throw Error("Unconfirmed reset result; inspect remote backup and Server identity before proceeding");
  return value;
}
async function remoteMaintenance(target,port,nodeId,upgrade=false){
  const {files,manifest}=bundle();
  return exchange(target,port,{method:upgrade?"upgrade":"inspect-version",manifest,expectedNode:nodeId,
    ...(upgrade?{files,authorized:true}:{})});
}
async function remoteRpc(target, port, argv, expectedNode) {
  if (!target) throw Error("SSH target is required");
  const { manifest } = bundle();
  try {
    const response = await exchange(target, port, {
      method: "rpc",
      manifest,
      argv,
      expectedNode,
    });
    return { target, port: port || null, ...response };
  } catch (error) {
    // An error during transport may occur after remote submission. Never
    // silently retry a different key or give a false failure confirmation.
    if (
      !error.known &&
      ["bot", "worker"].includes(argv[0]) &&
      argv[1] === "start"
    )
      error.uncertain = true;
    throw error;
  }
}
// Only the owner-bound node, remote Bot ID, worktree and SHA are used.
// The parent controls the task body, not routing or verification argv.
function executeRemote(record, _parent, api, limits = {}) {
  const b = record.remoteBinding;
  const d = Date.now() + (limits.totalMs ?? 5 * 60 * 1000);
  let cancelled = false,
    attempted = false,
    admitted = false,
    uncertainSubmission = false;
  const call = (args) =>
    remoteRpc(b.target, b.port, args, b.nodeId).then((r) => r.result);
  const delay = () => new Promise((resolve) => setTimeout(resolve, 500));
  const request = {
    id: record.id,
    recipientId: b.botId,
    root: b.root,
    base: b.base,
    body: record.body,
    checkArgv: record.checkArgv,
  };
  const done = (async () => {
    let lastError;
    while (Date.now() < d) {
      if (cancelled && !attempted) {
        api.record(
          record.id,
          null,
          "Cancelled before remote dispatch",
          null,
          "cancelled",
        );
        return;
      }
      try {
        if (!admitted && !cancelled) {
          attempted = true;
          const ack = await call([
            "worker",
            "start",
            "--job-json=" + JSON.stringify(request),
          ]);
          if (ack.id !== record.id) throw Error("Remote request ID mismatch");
          admitted = true;
        }
        if (cancelled) await call(["worker", "cancel", record.id]);
        const job = await call(["worker", "get", record.id]);
        if (job.id !== record.id) throw Error("Remote request ID mismatch");
        admitted = true;
        if (["running", "cancelling"].includes(job.state)) {
          await delay();
          continue;
        }
        if (job.state === "completed") {
          const r = job.result;
          if (
            !r ||
            r.base !== b.base ||
            r.checkExitCode !== 0 ||
            r.workerExitCode !== 0 ||
            !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(r.head || "") ||
            !/^[\w-]{1,100}$/.test(r.childTaskId || "") ||
            JSON.stringify(r.checkArgv) !== JSON.stringify(record.checkArgv) ||
            typeof r.diff !== "string" ||
            createHash("sha256").update(r.diff).digest("hex") !== r.diffSha256
          ) {
            api.record(
              record.id,
              null,
              "Remote result failed evidence validation; reconcile job " +
                record.id,
              null,
              "unknown",
            );
            return;
          }
          api.record(
            record.id,
            {
              ...r,
              nodeId: b.nodeId,
              remoteBotId: b.botId,
              remoteJobId: record.id,
            },
            null,
            null,
          );
        } else {
          api.record(
            record.id,
            job.result
              ? { ...job.result, nodeId: b.nodeId, remoteJobId: record.id }
              : null,
            job.error || "Remote job " + job.state,
            null,
            ["failed", "cancelled", "unknown"].includes(job.state)
              ? job.state
              : "unknown",
          );
        }
        return;
      } catch (error) {
        lastError = error;
        if (attempted && (!error.known || error.uncertain))
          uncertainSubmission = true;
        // Definitive rejection before an admission (e.g. host version, base or
        // identity mismatch) is a failure. After uncertain transport or admission
        // reconcile by the SAME id and never resubmit a different request.
        if (
          !admitted &&
          !uncertainSubmission &&
          !cancelled &&
          error.known &&
          !error.uncertain
        ) {
          api.record(record.id, null, error.message, null, "failed");
          return;
        }
        await delay();
      }
    }
    api.record(
      record.id,
      null,
      "Remote outcome unconfirmed; reconcile job " +
        record.id +
        " before retry" +
        (lastError ? ": " + lastError.message : ""),
      null,
      "unknown",
    );
  })();
  return {
    id: record.id,
    done,
    cancel() {
      cancelled = true;
    },
  };
}
module.exports = {
  remoteMaintenance,
  inspectInstalledRuntime,
  unpairedResetReview,resetUnpaired,
  knownUpgradeRuntime,
  remoteService,
  remoteRpc,
  runtimeManifest:()=>bundle().manifest,
  runtimeFingerprint,
  stagedCandidate,
  stagedTransfer,enrolledTransfer,enrollTransfer,
  PRIOR_218,
  executeRemote,
};
