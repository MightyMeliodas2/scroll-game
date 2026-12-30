"""One spiral fit on the PHerc. 1667 band, scored on held-out layer points.
   SPIRAL_FITTING=... python fit.py ARM STEPS SEED"""
import sys,os,json,time
SF=os.environ['SPIRAL_FITTING']      # path to villa/spiral-fitting; sys.path[:0]=[SF,SF+'/tests']
os.environ.setdefault('FIT_SPIRAL_DEVICE','cpu')
import numpy as np, torch
from scipy.spatial import cKDTree
from vc_object_store import ObjectStore
import object_store_fixture as fx
arm,steps,seed=sys.argv[1],int(sys.argv[2]),int(sys.argv[3])
d=np.load('truth.npz'); R=d['pts']; Z0,Z1=4600,4900
P=R[R[:,6]>0]                         # z y x turn radius layer onpapyrus
axis=dict(zip(d['zs'],d['axis']))
def theta_acw(z,y,x):                 # angle the fit uses for an ACW scroll, in turns
    c=np.array([axis[a] for a in z]); return (np.arctan2(y-c[:,1],-(x-c[:,0]))/(2*np.pi))%1
K=P[:,3]-theta_acw(P[:,0],P[:,1],P[:,2]); shift=np.median((K+.5)%1-.5); K=np.round(K-shift).astype(int)
rng=np.random.default_rng(1000+seed)
zs=np.unique(P[:,0]); th=theta_acw(P[:,0],P[:,1],P[:,2])
FR=fx.frame(volume='b1667')
def rays(n):
    out=[]
    for i in range(n):
        z=rng.choice(zs); a=rng.random(); m=(P[:,0]==z)&(abs((th-a+.5)%1-.5)<.002)
        q,k=P[m],K[m]; pts=[]
        for t in np.unique(k): pts.append((q[k==t][:,:3].mean(0),float(t)))
        if len(pts)>4: out.append(pts)
    return out
def curve(z,k):
    q=R[(R[:,0]==z)&(R[:,5]==k)]; o=np.argsort(q[:,3]); return q[o]
def patch(z,k,turn):
    '''Small mapped piece of one layer (60 x 80 voxels) centred on a ray crossing, 10 voxel grid.'''
    g=[]
    for zz in np.arange(z-30,z+31,10):
        q=curve(zz,k)
        if len(q)<50 or not q[0,3]<turn<q[-1,3]: return None
        rad=np.interp(turn,q[:,3],q[:,4]); t=turn+np.arange(-4,5)*10/(2*np.pi*rad)
        if t[0]<q[0,3] or t[-1]>q[-1,3]: return None
        i=np.searchsorted(q[:,3],t).clip(0,len(q)-1)
        if q[i,6].mean()<.7: return None
        g.append(np.c_[np.full(9,zz),np.interp(t,q[:,3],q[:,1]),np.interp(t,q[:,3],q[:,2])])
    return np.array(g)
def patched_rays(n):
    '''A ray across the scroll in one slice: a patch and its layer number at every crossing.'''
    out=[]
    while len(out)<n:
        z=rng.choice(zs[4:-4]); a=rng.random(); ray=[]
        m=(P[:,0]==z)&(abs((th-a+.5)%1-.5)<.0015)
        for t in np.unique(K[m]):
            q=P[m][K[m]==t]; g=patch(z,q[0,5],np.median(q[:,3]))
            if g is not None: ray.append((g,float(t)))
        if len(ray)>=12: out.append(ray)
    return out
def traces(n,wrong=0.,jitter=1.5):
    """Same size as a game round: 230-450 px along one layer in one slice.
    'wrong' = share of traces that slide onto the next layer half way."""
    out=[]; G=R[R[:,6]>0]
    while len(out)<n:
        z=rng.choice(zs); k=rng.choice(np.unique(G[:,5])); q=R[(R[:,0]==z)&(R[:,5]==k)]
        if len(q)<300: continue
        s=np.r_[0,np.cumsum(np.hypot(*np.diff(q[:,1:3],axis=0).T))]; L=rng.uniform(230,450)
        if s[-1]<L+20: continue
        a=rng.uniform(0,s[-1]-L); t=np.arange(a,a+L,14.); i=np.searchsorted(s,t)
        i=i[q[i,6]>0]
        if len(i)*14<.85*L or (np.diff(q[i,3])>.2).any(): continue
        p=q[i,:3].copy()
        if rng.random()<wrong:
            h=len(p)//2; o=R[(R[:,0]==z)&(R[:,6]>0)]
            sgn=rng.choice([-1,1]); ok=True
            for j in range(h,len(p)):
                c=o[abs(o[:,3]-(q[i[j],3]+sgn))<.004]
                if not len(c): ok=False;break
                p[j]=c[0,:3]
            if not ok: continue
        p[:,1:]+=rng.normal(0,jitter,(len(p),2)); out.append(p)
    return out
A=dict(rays=(6,0,0),t60=(6,60,0),t200=(6,200,0),t200bad=(6,200,.1),rays12=(12,0,0),r24=(24,0,0),r24t200=(24,200,0),r24t200bad=(24,200,.1))[arm]
ann=patched_rays(A[0]); 
# Every arm of a seed shares its rays and its held-out points: nothing near a trace of any arm counts.
rng=np.random.default_rng(2000+seed); good=traces(200); rng=np.random.default_rng(3000+seed); bad=traces(200,.1)
tr={0:[],1:good,2:bad}[bool(A[1])+bool(A[2])]
# held-out points: fixed set for every arm, minus anything close to a point this arm was given
er=np.random.default_rng(7); H=er.choice(len(P),40000,replace=False)
given=np.concatenate([g.reshape(-1,3) for r in ann for g,_ in r]+good+bad)
D=cKDTree(given*[2,1,1]).query(P[H,:3]*[2,1,1])[0]; H,D=H[D>25],D[D>25]
base=np.concatenate([g.reshape(-1,3) for r in ann for g,_ in r]); DB=cKDTree(base*[2,1,1]).query(P[H,:3]*[2,1,1])[0]
out=f'runs/{arm}_{steps}_{seed}'; os.makedirs(out,exist_ok=True); store=out+'/in.vcobj'
for f in os.listdir(out):
    if 'vcobj' in f: os.remove(out+'/'+f)
nid=1
with ObjectStore.create(store,author='bench',hostname='b') as db:
    for r in ann:
        for g,_ in r: fx.put_patch(db,g,scale=(.1,.1),coordinates=FR)
        fx.put_pcl(db,{nid+i:(g[3,4],w) for i,(g,w) in enumerate(r)},coordinates=FR,absolute=True); nid+=len(r)
    for t in tr:
        fx.put_pcl(db,{nid+i:(p,None) for i,p in enumerate(t)},coordinates=FR,absolute=False); nid+=len(t)
json.dump({'control_points':[dict(x=float(a[0]),y=float(a[1]),z=float(z)) for z,a in axis.items()]},open(out+'/umb.json','w'))
json.dump({'schema_version':1,'volume_uuid':'b1667','scroll':{'name':'PHerc1667','voxel_size_um':9.6,'spiral_outward_sense':'ACW','num_windings':44},'umbilicus':{'path':'umb.json'}},open(out+'/inputs.json','w'))
from fit_session import load_input_manifest,default_user_cache_dir,scroll_spec_config_defaults
from dataclasses import replace
from config import Config,FitConfig
import fit_spiral
spec,paths=load_input_manifest(out+'/inputs.json',cache_directory='/tmp/fc'); paths=replace(paths,cache_directory='/tmp/fc')
c=Config().as_dict(); c.update(scroll_spec_config_defaults(spec,c))
c.update(z_begin=Z0,z_end=Z1,optimizer_random_seed=seed+1,optimizer_num_training_steps=steps,optimizer_learning_rate=float(os.environ.get('LR','3e-4')),
 model_flow_bounds_radius=1500,model_flow_bounds_z_margin=64,model_initial_dr_per_winding=25.,
 input_use_fibers=False,input_use_normals=False,input_use_gradient_magnitude=False,input_use_winding_inference=False,input_use_outer_shell=False,
 loss_weight_dense_normals=0.,loss_weight_dense_spacing=0.,loss_weight_dense_spacing_density=0.,loss_weight_shell_outer=0.,dense_spacing_mode='grad_mag',
 pcl_unattached_pcl_min_point_spacing=10.,sample_count_absolute_winding_pcls=6,sample_count_relative_winding_pcls=6,sample_count_unattached_pcls_per_step=48,
 sample_count_regularisation_points=600,sample_count_minimum_spacing_independent_samples=400,loss_start_unattached_pcl_dt=10**9,loss_start_patch_dt=10**9,sample_count_patches_per_step=48,sample_count_points_per_patch=60,
 object_store_location=store,object_store_author='bench')
ctx=fit_spiral.FitContext(FitConfig(c),scroll=spec,paths=paths,run_dir=out,cache_dir='/tmp/fc')
ctx.load_host_inputs(); ctx.prepare_output(); ctx.build_device_state()
from sample_spiral import get_theta_and_radii
def score():
    ctx._bind_transform_to_current_parameters()
    with torch.no_grad():
        q=ctx.slice_to_spiral_transform(torch.tensor(np.array([g[3,4] for r in ann for g,_ in r]),dtype=torch.float32)); dr=ctx.dr_per_winding
        t,rr,s=get_theta_and_radii(q[...,1:],dr); given_err=float(np.abs((s/dr).numpy()-np.array([k for r in ann for _,k in r])).mean())
    return dict(given_err=round(given_err,3),**_score())
def _score():
    ctx._bind_transform_to_current_parameters(); res=[]
    with torch.no_grad():
        for b in np.array_split(H,8):
            q=ctx.slice_to_spiral_transform(torch.tensor(P[b,:3],dtype=torch.float32)); dr=ctx.dr_per_winding
            t,r,s=get_theta_and_radii(q[...,1:],dr); res.append(torch.stack([s/dr,t/(2*np.pi)],-1).numpy())
    w=np.concatenate(res); cont=w[:,0]+w[:,1]; true=P[H,3]-shift
    e=cont-true
    return dict(right=float((abs(e)<.5).mean()),tight=float((abs(e)<.25).mean()),mean_abs=float(abs(e).mean()),n=len(e),bands={f'{a}-{b}':round(float((abs(e[(DB>=a)&(DB<b)])<.5).mean()),3) for a,b in ((0,60),(60,150),(150,999))})
log=[dict(step=0,**score())]; print(arm,log[-1],flush=True); t0=time.time()
for i in range(steps):
    loss,losses,_,_=ctx.step(i)
    if (i+1)%max(1,steps//int(os.environ.get('EV','5')))==0:
        log.append(dict(step=i+1,sec=round(time.time()-t0),loss=float(loss),**score())); print(arm,seed,log[-1],flush=True)
json.dump(dict(arm=arm,seed=seed,traces=len(tr),rays=len(ann),patches=sum(map(len,ann)),log=log),open(out+'/result.json','w'))
