import sys; sys.path.insert(0,'src'); from rast import *; import random
random.seed(4); T=[]
for a in AG:
    for k in range(3):
        t=.5; g=[]; cur='idle'
        while t<14:
            s=random.choice([x for x in ST if x!=cur]); g.append([round(t*24)/24,s]); cur=s; t+=random.choice([.12,.2,.3,.42,.8,1.3])
        T.append(dict(a=a,first='idle',go=g,t0=0,t1=15))
json.dump(T,open('work/c.in','w')); subprocess.check_call(['node','src/seq.mjs','work/c.in','work/c.out']); R=json.load(open('work/c.out'))
rows=[]
for tr,r in zip(T,R):
    im=[]
    for f in r['frames']:
        s,c=surf(72,72,(255,255,255)); mark(c,f,0,0,72,LIGHT); im.append(np.asarray(s.toarray())[:,:,:3].astype(float).mean(2)/255)
    d=[abs(im[r['ids'][i]]-im[r['ids'][i-1]]).mean() for i in range(1,len(r['ids']))]
    G=[round(g[0]*24) for g in tr['go']]
    for i,v in enumerate(d,1):
        kind='idle'
        for j,g in enumerate(G):
            if g<=i<g+12 and (j+1==len(G) or i<G[j+1] or i==g): kind='cut' if i==g and j and g-G[j-1]<12 else 'start' if i==g else 'pass'
            if i==g+12: kind='land'
        rows.append((v,kind,tr['a'],i,[x for x in tr['go'] if x[0]*24<=i+.1][-1:] ))
for k in ('idle','pass','start','land','cut'):
    v=np.array([r[0] for r in rows if r[1]==k]); print(k,len(v),'median %.4f p95 %.4f max %.4f'%(np.median(v),np.percentile(v,95),v.max()))
for r in sorted(rows,key=lambda r:-r[0])[:14]: print(r)
