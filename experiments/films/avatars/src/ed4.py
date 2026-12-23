import re
s=open('app/agents.js').read()
def line(ag,st_,new):
    global s
    i=s.index(f"export const {ag} ="); i=s.index(f"\n  {st_}: ",i); j=s.index("\n",i+1); s=s[:i]+f"\n  {st_}: "+new+s[j:]
i=s.index("const wrench"); j=s.index("\n",i)
s=s[:i]+"const wrench = (deg) => { const f = turn(41, 41, deg); return [warp(arc(41, 41, 25, 25, -78, 168, [7.5, 12, 14, 15.5, 14, 12, 7.5], { dry: 0, sk: 0 }), f), warp(bar(58, 58, 93, 93, 18, 21, { dry: 0.35 }), f)]; };"+s[j:]
s=s.replace("s: wrench(a), d: [D(40, 38, 14.5,","s: wrench(a), d: [D(41, 41, 14,")
line('security','error',"st(1.6, (u) => { const k = key(u, [[0, 0], [0.3, 0], [0.4, 4], [0.5, 0], [0.6, 3], [0.72, 0], [1, 0]]); return { s: [strip([[6, 21, 20, 7], [29 - k, 50, 47 - k, 50], [6, 79, 20, 93]], { dry: 0 }), strip([[80, 7, 94, 21], [53 + k, 50, 71 + k, 50], [80, 93, 94, 79]], { dry: 0 })], d: [D(50, 50, 13 + k * 0.4)] }; }, [[0.4, 'dab_land', 0.3], [0.6, 'dab_land', 0.3]]),")
line('release','error',"st(2, (u) => { const b = 0.7 * wave(u); return { s: [strip([[2, 25, 17, 8], [38, 53, 47, 42], [76, 85.5, 76.5, 85]], { dry: 0 }), strip([[68, 7, 83, 24], [36, 42, 46, 53], [6, 85, 6.5, 85.5]], { dry: 0 })], d: [D(89 + b * 1.4, 77, 11.5, { a: b * 10 })] }; }),")
line('release','paused',"st(3, (u) => { const b = 0.3 * wave(u); return { s: [strip([[14, 18, 40, 35], [14.5, 90, 40, 89.5]], { dry: 0, sk: 0 }), strip([[60, 48, 86, 65], [60, 89.5, 85.6, 90]], { dry: 0, sk: 0 })], d: [D(55, 27 + b, 14)] }; }),")
s=s.replace("[62, 66, 60, 51], [90, 38, 89, 36]","[62, 67, 61, 54], [90, 38, 89, 36]")
for a in ('handoff','fixer','security','qa'):
    i=s.index(f"export const {a} ="); i=s.index("\n  paused:",i); j=s.index("\n",i+1); s=s[:i]+s[i:j].replace("dry: 0.2","dry: 0")+s[j:]
open('app/agents.js','w').write(s)
l=open('src/look.py').read()
l+='''
if w=='all': # every passage of an agent, 7 drawings each, 3 columns
    a=sys.argv[2]; P=[(x,y) for x in ST for y in ST if x!=y]; Q=[]
    for r in range(19):
        for c in range(3):
            k=c*19+r
            for i in range(7): Q.append(dict(a=a,**{'from':P[k][0]},to=P[k][1],h=(i+1)/8) if k<len(P) else dict(a=a,s='idle',t=0))
    grid(Q,21,95,f'work/all_{a}.png')
'''
open('src/look.py','w').write(l)
