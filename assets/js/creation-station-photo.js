// Redraws a photo before it is saved. The new copy holds only the picture, so the
// place, time and phone details a camera hides inside the file are left behind.
const LONGEST_SIDE=2000;

export async function cleanPhoto(file){
  let picture;
  try{picture=await createImageBitmap(file,{imageOrientation:'from-image'})}
  catch{throw new Error('That photo could not be opened. Please choose a JPEG, PNG or WebP photo, or take a screenshot of it and use that.')}
  const scale=Math.min(1,LONGEST_SIDE/Math.max(picture.width,picture.height)),canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(picture.width*scale));canvas.height=Math.max(1,Math.round(picture.height*scale));
  const pen=canvas.getContext('2d');
  // JPEG has no see-through areas, so they become white instead of black.
  pen.fillStyle='#fff';pen.fillRect(0,0,canvas.width,canvas.height);
  pen.drawImage(picture,0,0,canvas.width,canvas.height);picture.close();
  const blob=await new Promise(done=>canvas.toBlob(done,'image/jpeg',.88));
  if(!blob)throw new Error('That photo could not be prepared. Please try a different one.');
  // The original file name can hold a child's name, so it is not kept.
  return new File([blob],'photo.jpg',{type:'image/jpeg'});
}
