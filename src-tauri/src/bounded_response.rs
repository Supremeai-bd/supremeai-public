use futures_util::{Stream, StreamExt};

pub(crate) const MAX_BROWSER_RESPONSE_BYTES: usize = 2_000_000;

// বাংলা মন্তব্য: পুরোনো prefix/truncation আচরণ রাখি, কিন্তু পুরো body নামিয়ে পরে কাটব না।
// cap ছুঁলেই stream drop হয়; পরের chunk বা অনন্ত response-এর জন্য অপেক্ষা নেই।
pub(crate) async fn read_capped_stream<S, B, E>(stream: S, limit: usize) -> Result<Vec<u8>, String>
where
    S: Stream<Item = Result<B, E>>,
    B: AsRef<[u8]>,
    E: std::fmt::Display,
{
    let mut body = Vec::with_capacity(limit.min(8192));
    futures_util::pin_mut!(stream);
    while body.len() < limit {
        let Some(chunk) = stream.next().await else { break };
        let chunk = chunk.map_err(|e| format!("Failed to read response body: {e}"))?;
        let bytes = chunk.as_ref();
        let remaining = limit - body.len();
        body.extend_from_slice(&bytes[..bytes.len().min(remaining)]);
    }
    Ok(body)
}

#[cfg(test)]
mod bounded_response_tests {
    use super::*;
    use futures_util::stream;
    use std::cell::Cell;

    fn read(chunks: Vec<Result<Vec<u8>, &'static str>>, limit: usize) -> Result<Vec<u8>, String> {
        tauri::async_runtime::block_on(read_capped_stream(stream::iter(chunks), limit))
    }

    #[test]
    fn preserves_empty_small_and_exact_limit_bodies() {
        assert_eq!(read(vec![], 4).unwrap(), b"");
        assert_eq!(read(vec![Ok(b"ab".to_vec()), Ok(b"c".to_vec())], 4).unwrap(), b"abc");
        assert_eq!(read(vec![Ok(b"ab".to_vec()), Ok(b"cd".to_vec())], 4).unwrap(), b"abcd");
    }

    #[test]
    fn caps_one_large_chunk_and_many_small_chunks() {
        assert_eq!(read(vec![Ok(b"abcdef".to_vec())], 4).unwrap(), b"abcd");
        assert_eq!(read(vec![Ok(b"abc".to_vec()), Ok(b"def".to_vec())], 4).unwrap(), b"abcd");
    }

    #[test]
    fn never_polls_again_after_reaching_limit() {
        let polls = Cell::new(0);
        let chunks = stream::iter(vec![Ok::<_, &str>(b"abcd".to_vec()), Err("must not read")])
            .inspect(|_| polls.set(polls.get() + 1));
        let body = tauri::async_runtime::block_on(read_capped_stream(chunks, 4)).unwrap();
        assert_eq!(body, b"abcd");
        assert_eq!(polls.get(), 1);
    }

    #[test]
    fn zero_limit_never_polls_and_read_failure_is_not_a_success() {
        assert_eq!(read(vec![Err("must not read")], 0).unwrap(), b"");
        assert_eq!(read(vec![Ok(b"a".to_vec()), Err("broken stream")], 4).unwrap_err(),
                   "Failed to read response body: broken stream");
    }
}
