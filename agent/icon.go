package main

import (
	"bytes"
	_ "embed"
	"encoding/binary"
	"image"
	"image/color"
	"image/png"
)

//go:embed assets/icon.png
var iconPNG []byte

// trayIcon is VinVerdict's app icon, shrunk to 32×32 (each pixel the average of its block) and wrapped as an .ico,
// which is what the Windows tray takes. An .ico may hold a PNG since Windows Vista.
func trayIcon() []byte {
	src, err := png.Decode(bytes.NewReader(iconPNG))
	if err != nil {
		return nil
	}
	small := shrink(src, 32)
	var p bytes.Buffer
	if png.Encode(&p, small) != nil {
		return nil
	}
	return ico(p.Bytes(), 32)
}

func shrink(src image.Image, size int) *image.NRGBA {
	b := src.Bounds()
	out := image.NewNRGBA(image.Rect(0, 0, size, size))
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			x0, x1 := b.Min.X+x*b.Dx()/size, b.Min.X+(x+1)*b.Dx()/size
			y0, y1 := b.Min.Y+y*b.Dy()/size, b.Min.Y+(y+1)*b.Dy()/size
			var r, g, bl, al, n uint64
			for yy := y0; yy < y1; yy++ {
				for xx := x0; xx < x1; xx++ {
					c := color.NRGBAModel.Convert(src.At(xx, yy)).(color.NRGBA)
					r, g, bl, al, n = r+uint64(c.R), g+uint64(c.G), bl+uint64(c.B), al+uint64(c.A), n+1
				}
			}
			if n > 0 {
				out.SetNRGBA(x, y, color.NRGBA{uint8(r / n), uint8(g / n), uint8(bl / n), uint8(al / n)})
			}
		}
	}
	return out
}

// ico wraps one PNG image in an .ico file: a 6-byte header, one 16-byte directory entry, then the PNG.
func ico(pngBytes []byte, size int) []byte {
	var b bytes.Buffer
	_ = binary.Write(&b, binary.LittleEndian, [3]uint16{0, 1, 1})
	dim := uint8(size)
	if size >= 256 {
		dim = 0
	}
	b.Write([]byte{dim, dim, 0, 0})
	_ = binary.Write(&b, binary.LittleEndian, [2]uint16{1, 32})
	_ = binary.Write(&b, binary.LittleEndian, [2]uint32{uint32(len(pngBytes)), 22})
	b.Write(pngBytes)
	return b.Bytes()
}
