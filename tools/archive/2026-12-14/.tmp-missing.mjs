import fs from 'fs';
const orig=fs.readFileSync('backup/值班日记-基线-原始.html','utf8').replace(/\r/g,'').trim().split('\n');
const main=fs.readFileSync('src/main.js','utf8').replace(/\r/g,'').split('\n');
const ex=[]; for(const [a,b] of [[1798,1811],[1813,1833],[2310,2314],[2439,2445],[2707,2716],[2718,2774],[1318,1318],[1328,1328],[1333,1333],[1400,1400],[1402,1402],[2078,2095],[2207,2212],[2254,2254],[2272,2272],[2361,2361],[2513,2513],[2530,2530],[2567,2571],[2610,2625],[2653,2653],[647,647],[656,656],[700,700],[703,704],[708,709],[714,715],[736,736],[745,746],[751,754],[877,877],[881,881],[883,883],[971,971],[973,973],[2970,2970],[2973,2973]]) for(let i=a;i<=b;i++)ex.push(i);
const set=new Set(main.map(s=>s.trim()).filter(Boolean)); let arr=[];
for(let i=328;i<=3337;i++){if(ex.includes(i))continue;const s=orig[i-1].trim();if(s && !set.has(s)) arr.push(i)}
let ranges=[]; for(const i of arr){let l=ranges[ranges.length-1]; if(l&&i===l[1]+1)l[1]=i; else ranges.push([i,i])}
console.log(JSON.stringify({count:arr.length,ranges},null,2));
