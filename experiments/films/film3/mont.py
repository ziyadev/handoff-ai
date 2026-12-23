import sys
from PIL import Image
out=sys.argv[1]; cols=int(sys.argv[2]); files=sys.argv[3:]
ims=[Image.open(f).convert('RGB') for f in files]
w,h=ims[0].size; rows=(len(ims)+cols-1)//cols
M=Image.new('RGB',(cols*w+(cols-1)*6,rows*h+(rows-1)*6),(90,90,90))
for i,im in enumerate(ims): M.paste(im,((i%cols)*(w+6),(i//cols)*(h+6)))
M.save(out)
