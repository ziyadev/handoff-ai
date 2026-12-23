import sys, glob
from PIL import Image
d=sys.argv[1]; c=int(sys.argv[2]) if len(sys.argv)>2 else 3; div=float(sys.argv[3]) if len(sys.argv)>3 else 2
fs=sorted(f for f in glob.glob(d+'/t*.png')); ims=[Image.open(f) for f in fs]; w,h=ims[0].size; w=int(w/div); h=int(h/div); r=(len(ims)+c-1)//c
S=Image.new('RGB',(w*c,h*r),(90,90,90))
for i,im in enumerate(ims): S.paste(im.resize((w-4,h-4)),((i%c)*w,(i//c)*h))
S.save(d+'/sheet.png'); print(S.size, [f.split('/')[-1][1:-4] for f in fs])
