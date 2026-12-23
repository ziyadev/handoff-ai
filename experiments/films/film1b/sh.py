import sys,glob
from PIL import Image
d=sys.argv[1]; cols=int(sys.argv[2]) if len(sys.argv)>2 else 2
fs=sorted(glob.glob(d+'/t*.png')); w=1920//cols; hh=w*9//16; rows=(len(fs)+cols-1)//cols
s=Image.new('RGB',(1920,hh*rows),(60,60,60))
for i,f in enumerate(fs): s.paste(Image.open(f).resize((w-4,hh-4)),((i%cols)*w,(i//cols)*hh))
s.save(d+'/sh.png')
