import json,sys
D='../../wuwa-calc-data/data/character_results/'; S=sys.argv[1]
n=0; gone=0
import glob
for p in [sys.argv[2]]:
  for x in json.load(open(p,encoding='utf-8')):
    n+=1; nm=x['name'].replace('ZZdrop-',''); o=json.load(open(D+'results/'+nm.replace('Rotation_','Results_'),encoding='utf-8'))['results']
    a=set(o['issues']['errors']+o['issues']['warnings']); b=set(x['issues']['errors']+x['issues']['warnings']); t=o['dpsStats']['twoMinDps']
    if a!=b or abs(x['two']-t)>1:
      print(('DROP ' if 'ZZdrop' in x['name'] else '')+nm[9:-5], f"{t:.0f} -> {x['two']:.0f}", '' if b else 'CLEAN'); [print('     -',m) for m in a-b]; [print('     +',m) for m in b-a]
      if 'ZZdrop' in x['name']: print('     left:',b)
print(n)
