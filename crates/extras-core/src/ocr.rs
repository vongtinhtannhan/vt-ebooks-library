//! Text recognition with the engine built into Windows. Runs entirely on this computer.
use book_domain::errors::AppError;
use windows::core::HSTRING;
use windows::Globalization::Language;
use windows::Graphics::Imaging::BitmapDecoder;
use windows::Media::Ocr::OcrEngine;
use windows::Storage::Streams::{DataWriter, InMemoryRandomAccessStream};

fn read(bytes: &[u8], language: Option<&str>) -> windows::core::Result<String> {
    let stream = InMemoryRandomAccessStream::new()?;
    let writer = DataWriter::CreateDataWriter(&stream)?;
    writer.WriteBytes(bytes)?;
    writer.StoreAsync()?.get()?;
    writer.DetachStream()?;
    stream.Seek(0)?;
    let bitmap = BitmapDecoder::CreateAsync(&stream)?.get()?.GetSoftwareBitmapAsync()?.get()?;
    let preferred = language.and_then(|tag| {
        let language = Language::CreateLanguage(&HSTRING::from(tag)).ok()?;
        OcrEngine::TryCreateFromLanguage(&language).ok()
    });
    let engine = match preferred {
        Some(engine) => engine,
        None => OcrEngine::TryCreateFromUserProfileLanguages()?,
    };
    let mut text = String::new();
    for line in engine.RecognizeAsync(&bitmap)?.get()?.Lines()? {
        text.push_str(&line.Text()?.to_string());
        text.push('\n');
    }
    Ok(text)
}

/// `language` is a tag such as "vi" or "en-US"; the Windows language pack must be installed.
pub fn recognize(image: &[u8], language: Option<&str>) -> Result<String, AppError> {
    if image.len() > 32 * 1024 * 1024 {
        return Err(AppError::Validation("Image is too large to read".into()));
    }
    read(image, language).map_err(|e| AppError::Internal(format!("Text recognition failed: {e}")))
}
