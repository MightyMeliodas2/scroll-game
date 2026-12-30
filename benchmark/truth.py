"""Answer key for a z band of PHerc. 1667: points on published layers, each with a turn number.
Coordinates are pyramid level 2 voxels (9.6 um), z y x."""
import os,sys; sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','tools'))
import numpy as np, scrolldata as sd
from scipy import ndimage as ndi
Z0,Z1=4600,4900            # level 2
F=4
m=sd.layer_meshes("PHerc1667","20251217075048")
vol=sd.volume("PHerc1667/volumes/20251217075048-2.399um-0.2m-78keV-masked.zarr",2)
zs=np.arange(Z0-10,Z1+11,10)
# axis: centroid of the innermost published wrap
c=[np.nanmean(sd.cross_section(m[11],z*F)/F,axis=0) for z in zs]
c=np.array(c); c=np.c_[np.polyval(np.polyfit(zs,c[:,0],2),zs),np.polyval(np.polyfit(zs,c[:,1],2),zs)]
rows=[]
for zi,z in enumerate(zs):
    if not Z0<=z<Z1: continue
    im=ndi.maximum_filter(np.asarray(vol[z]),5)
    turns={}
    for k,x in m.items():
        p=sd.cross_section(x,z*F)/F; ok=np.isfinite(p[:,0]); p=p[ok]
        if len(p)<50: continue
        d=p-c[zi]; th=np.unwrap(np.arctan2(d[:,1],d[:,0]))/(2*np.pi); r=np.hypot(*d.T)
        turns[k]=(p,th,r)
    # direction: does radius grow with angle inside the multi-turn meshes?
    s=np.sign(sum(np.polyfit(turns[k][1],turns[k][2],1)[0] for k in (13,18,23)))
    prev=None
    for k,(p,th,r) in turns.items():
        t=th*s
        if t[-1]<t[0]: p,t,r=p[::-1],t[::-1],r[::-1]
        # whole turns: start of the mesh labelled k sits near k turns
        if prev is None: off=np.round(k-t[0])
        else: off=np.round((prev[0] if k==prev[1] else k+prev[2])-t[0])
        t=t+off
        if prev is None: base=t[0]-k
        prev=(t[-1],k+int(np.round(t[-1]-t[0])),base)
        yx=np.round(p[:,::-1]).astype(int); inb=(yx>=0).all(1)&(yx<im.shape[0]).all(1)
        on=np.zeros(len(p),bool); on[inb]=im[yx[inb,0],yx[inb,1]]>95
        for q,tt,rr,o in zip(p,t,r,on): rows.append((z,q[1],q[0],tt,rr,k,o))
R=np.array(rows); np.savez('truth.npz',pts=R,zs=zs,axis=c,sense=s)
print('points',len(R),'on papyrus',R[:,6].mean().round(3),'sense',s,'turns',R[:,3].min().round(2),R[:,3].max().round(2))
# check: along any ray, turn number must rise with radius
bad=n=0
for z in np.unique(R[:,0])[::6]:
    q=R[(R[:,0]==z)&(R[:,6]>0)]; f=q[:,3]%1
    for a in np.arange(0,1,.05):
        w=q[abs((f-a+.5)%1-.5)<.004]; w=w[np.argsort(w[:,4])]; t=np.round(w[:,3]-a); g=np.diff(t); g=g[g!=0]; bad+=(g<0).sum(); n+=len(g)
for k in np.unique(R[:,5]): q=R[(R[:,5]==k)&(R[:,0]==R[0,0])]; print(int(k),q[0,3].round(2),q[-1,3].round(2),end=' | ')
print('\norder violations',bad,'of',n)
