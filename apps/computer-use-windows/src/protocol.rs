use serde_json::{json, Value};
use std::io::{self, Read, Write};

const MAX_FRAME: usize = 16 * 1024 * 1024;

// 控制线程不能在 UIA 或启动进程阻塞时失去中断能力。即使工作线程刚返回成功，已发生的中断也优先。
pub fn wait_for_reply(
    replies: &std::sync::mpsc::Receiver<Result<Value, &'static str>>,
    timeout: std::time::Duration,
    check: impl Fn() -> Result<(), &'static str>,
) -> Result<Value, &'static str> {
    use std::{
        sync::mpsc::RecvTimeoutError,
        time::{Duration, Instant},
    };
    let deadline = Instant::now() + timeout;
    loop {
        check()?;
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err("TIMEOUT");
        }
        match replies.recv_timeout(left.min(Duration::from_millis(10))) {
            Ok(result) => {
                check()?;
                return result;
            }
            Err(RecvTimeoutError::Disconnected) => return Err("INTERNAL"),
            Err(RecvTimeoutError::Timeout) => {}
        }
    }
}

// 与 services/computer-use/src/framing.ts 相同。信任状态只由继承管道与签名决定。
pub fn serve(
    mut input: impl Read,
    mut output: impl Write,
    trusted: bool,
    mut dispatch: impl FnMut(&str, &Value) -> Result<Value, &'static str>,
) -> io::Result<()> {
    let mut header = [0; 4];
    while input.read(&mut header[..1])? != 0 {
        input.read_exact(&mut header[1..])?;
        let size = u32::from_be_bytes(header) as usize;
        if !(1..=MAX_FRAME).contains(&size) {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let mut body = vec![0; size];
        input.read_exact(&mut body)?;
        let request: Value =
            serde_json::from_slice(&body).map_err(|_| io::ErrorKind::InvalidData)?;
        let method = request["method"]
            .as_str()
            .ok_or(io::ErrorKind::InvalidData)?;
        let result = if trusted || method == "health" {
            dispatch(
                method,
                if trusted {
                    &request["params"]
                } else {
                    &Value::Null
                },
            )
        } else {
            Err("POLICY_DENIED")
        };
        let terminate = matches!(result, Err("TIMEOUT" | "SCREEN_LOCKED" | "USER_STOPPED"));
        let reply = match result {
            Ok(value) => json!({"ok":true,"value":value}),
            Err(code) => json!({"ok":false,"code":code}),
        };
        let mut bytes = serde_json::to_vec(&reply)?;
        if bytes.len() > MAX_FRAME {
            bytes = br#"{"ok":false,"code":"INTERNAL"}"#.to_vec();
        }
        output.write_all(&(bytes.len() as u32).to_be_bytes())?;
        output.write_all(&bytes)?;
        output.flush()?;
        #[cfg(windows)]
        crate::monitor::busy(false);
        if terminate {
            break;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(body: &[u8]) -> Vec<u8> {
        [&(body.len() as u32).to_be_bytes()[..], body].concat()
    }

    #[test]
    fn multiple_frames_never_enable_control() {
        let input = [
            frame(br#"{"method":"health"}"#),
            frame(br#"{"method":"list_apps","params":{"trusted":true}}"#),
        ]
        .concat();
        let mut out = Vec::new();
        serve(&input[..], &mut out, false, |_, p| {
            assert!(p.is_null());
            Ok(json!({"protocolVersion":1}))
        })
        .unwrap();
        let expected = [
            frame(br#"{"ok":true,"value":{"protocolVersion":1}}"#),
            frame(br#"{"code":"POLICY_DENIED","ok":false}"#),
        ]
        .concat();
        assert_eq!(out, expected);
    }

    #[test]
    fn stalled_or_completed_worker_cannot_override_interrupt() {
        use std::{cell::Cell, time::Duration};
        let (tx, rx) = std::sync::mpsc::channel();
        let calls = Cell::new(0);
        assert_eq!(
            wait_for_reply(&rx, Duration::from_secs(5), || {
                calls.set(calls.get() + 1);
                if calls.get() > 1 {
                    Err("USER_STOPPED")
                } else {
                    Ok(())
                }
            }),
            Err("USER_STOPPED")
        );
        tx.send(Ok(json!({"private":true}))).unwrap();
        assert_eq!(
            wait_for_reply(&rx, Duration::from_secs(5), || Err("SCREEN_LOCKED")),
            Err("SCREEN_LOCKED")
        );
        assert_eq!(
            wait_for_reply(&rx, Duration::ZERO, || Ok(())),
            Err("TIMEOUT")
        );
    }
    #[test]
    fn timeout_closes_connection_before_next_action() {
        let input = frame(br#"{"method":"inspect_action","params":{"state_id":"s"}}"#).repeat(2);
        let mut out = vec![];
        serve(&input[..], &mut out, true, |m, p| {
            assert_eq!(m, "inspect_action");
            assert_eq!(p["state_id"], "s");
            Err("TIMEOUT")
        })
        .unwrap();
        assert_eq!(out, frame(br#"{"code":"TIMEOUT","ok":false}"#));
    }

    #[test]
    fn malformed_input_terminates_without_reply() {
        for input in [
            vec![0, 0],
            vec![0; 4],
            vec![1, 0, 0, 1],
            vec![0, 0, 0, 5, 1],
            frame(b"{"),
        ] {
            let mut out = Vec::new();
            assert!(serve(&input[..], &mut out, false, |_, _| panic!()).is_err());
            assert!(out.is_empty());
        }
    }
}
