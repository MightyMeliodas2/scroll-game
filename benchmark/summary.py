import json,glob,numpy as np
D={}
for f in sorted(glob.glob('runs/*_500_*/result.json')):
    j=json.load(open(f)); D.setdefault(j['arm'],[]).append((j['seed'],j['log'][-1]))
for a in ('r24','r24t200','r24t200bad'):
    v=[l for _,l in sorted(D[a],key=lambda t:t[0])]; print(a,'layers off',[round(l['mean_abs'],2) for l in v],round(np.mean([l['mean_abs'] for l in v]),2),'right',[round(l['right'],3) for l in v],round(np.mean([l['right'] for l in v]),3))
