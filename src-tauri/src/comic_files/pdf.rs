//! PDF, each page rendered to a JPEG for the reader. A PDF's parts point anywhere in it, so it
//! opens once it's all here (the download fetches it first).

use std::{
    panic::{catch_unwind, AssertUnwindSafe},
    sync::Arc,
};

use hayro::{
    hayro_interpret::InterpreterSettings, hayro_syntax::Pdf, vello_cpu::color::palette::css::WHITE, PixmapSettings,
    RenderCache, RenderSettings,
};

use super::{PageEntry, PageImage, PageSet, PagesError};
use crate::transfers::ByteSource;

/// PDFs are read whole into memory.
const MAX_PDF_BYTES: u64 = 512 * 1024 * 1024;
/// Rendered width in pixels: sharp on big screens, light enough for phones.
const TARGET_WIDTH: f32 = 1600.0;
const MAX_PIXELS: f32 = 40_000_000.0;

pub struct PdfPages {
    data: Arc<Vec<u8>>,
    entries: Vec<PageEntry>,
}

fn pdf_damaged() -> PagesError {
    PagesError::Damaged("This PDF can't be read".to_string())
}

impl PdfPages {
    pub fn open(source: Arc<dyn ByteSource>) -> Result<Self, PagesError> {
        if source.len() > MAX_PDF_BYTES {
            return Err(PagesError::Damaged("This PDF is too big".to_string()));
        }
        let mut data = vec![0; source.len() as usize];
        let read = source.read_at(0, &mut data)?;
        data.truncate(read);
        let data = Arc::new(data);
        let count = catch_unwind(AssertUnwindSafe(|| Pdf::new(Arc::clone(&data)).map(|pdf| pdf.pages().len())))
            .map_err(|_| pdf_damaged())?
            .map_err(|_| pdf_damaged())?;
        if count == 0 || count > super::MAX_PAGES {
            return Err(pdf_damaged());
        }
        let entries = (1..=count).map(|number| PageEntry { name: format!("{number}") }).collect();
        Ok(Self { data, entries })
    }

    fn render(&self, index: usize) -> Result<Vec<u8>, PagesError> {
        let pdf = Pdf::new(Arc::clone(&self.data)).map_err(|_| pdf_damaged())?;
        let page = pdf.pages().get(index).ok_or_else(|| PagesError::Damaged("No such page".to_string()))?;
        let (width, height) = page.render_dimensions();
        if !(width > 1.0 && height > 1.0) {
            return Err(pdf_damaged());
        }
        let mut scale = (TARGET_WIDTH / width).clamp(0.25, 8.0);
        let pixels = width * height * scale * scale;
        if pixels > MAX_PIXELS {
            scale *= (MAX_PIXELS / pixels).sqrt();
        }
        if width * scale > u16::MAX as f32 || height * scale > u16::MAX as f32 {
            return Err(PagesError::Damaged("This page is too big".to_string()));
        }
        let pixmap = hayro::render(
            page,
            &RenderCache::new(),
            &InterpreterSettings::default(),
            &RenderSettings::default(),
            &PixmapSettings { x_scale: scale, y_scale: scale, bg_color: WHITE },
        );
        let (w, h) = (u32::from(pixmap.width()), u32::from(pixmap.height()));
        // A white background: every pixel is opaque, so premultiplied RGBA is plain RGBA.
        let rgba = image::RgbaImage::from_raw(w, h, pixmap.data_as_u8_slice().to_vec()).ok_or_else(pdf_damaged)?;
        let rgb = image::DynamicImage::ImageRgba8(rgba).into_rgb8();
        let mut out = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 88)
            .encode_image(&rgb)
            .map_err(|_| pdf_damaged())?;
        Ok(out)
    }
}

impl PageSet for PdfPages {
    fn pages(&self) -> &[PageEntry] {
        &self.entries
    }

    fn read_page(&self, index: usize) -> Result<PageImage, PagesError> {
        // A damaged PDF can make the renderer panic: that's one bad page, not a crash.
        let bytes = catch_unwind(AssertUnwindSafe(|| self.render(index))).map_err(|_| pdf_damaged())??;
        Ok(PageImage { bytes, content_type: "image/jpeg" })
    }
}

#[cfg(test)]
mod tests {
    use super::super::open_pages;
    use super::*;

    /// A two-page PDF: a red square on page 1, a blue one on page 2.
    fn two_page_pdf() -> Vec<u8> {
        let streams = ["1 0 0 rg 20 20 100 100 re f", "0 0 1 rg 20 20 100 100 re f"];
        let mut objects = vec![
            "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
            "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>".to_string(),
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Contents 5 0 R >>".to_string(),
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Contents 6 0 R >>".to_string(),
        ];
        for stream in streams {
            objects.push(format!("<< /Length {} >>\nstream\n{stream}\nendstream", stream.len()));
        }
        let mut out = b"%PDF-1.4\n".to_vec();
        let mut offsets = Vec::new();
        for (index, object) in objects.iter().enumerate() {
            offsets.push(out.len());
            out.extend(format!("{} 0 obj\n{object}\nendobj\n", index + 1).as_bytes());
        }
        let xref = out.len();
        out.extend(format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).as_bytes());
        for offset in offsets {
            out.extend(format!("{offset:010} 00000 n \n").as_bytes());
        }
        out.extend(format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", objects.len() + 1).as_bytes());
        out
    }

    #[test]
    fn pdf_pages_render_to_images() {
        let pages = open_pages(Arc::new(two_page_pdf()), &std::env::temp_dir()).unwrap();
        assert_eq!(pages.pages().len(), 2);
        let first = pages.read_page(0).unwrap();
        assert_eq!(first.content_type, "image/jpeg");
        let image = image::load_from_memory(&first.bytes).unwrap().into_rgb8();
        assert_eq!(image.width(), 1600);
        assert_eq!(image.height(), 2400);
        // The square is in the lower left (PDF's origin), red on page 1 and blue on page 2.
        let red = image.get_pixel(400, 2400 - 400);
        assert!(red[0] > 200 && red[2] < 60, "{red:?}");
        let blue = image::load_from_memory(&pages.read_page(1).unwrap().bytes).unwrap().into_rgb8();
        let pixel = blue.get_pixel(400, 2400 - 400);
        assert!(pixel[2] > 200 && pixel[0] < 60, "{pixel:?}");
        assert!(pages.read_page(2).is_err());
    }

    #[test]
    fn a_damaged_pdf_is_refused() {
        let mut file = two_page_pdf();
        file.truncate(60);
        assert!(matches!(open_pages(Arc::new(file), &std::env::temp_dir()), Err(PagesError::Damaged(_))));
    }
}
