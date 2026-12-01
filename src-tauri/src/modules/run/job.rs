//! A Windows Job Object around a started process, so stopping it ends every process it started,
//! including ones that left the tree, and closing Pragma ends them too. Unix uses process groups.

#[cfg(windows)]
mod imp {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE};

    pub(in crate::modules::run) struct ProcessJob(HANDLE);

    // A job handle is a kernel handle; any thread may use or close it.
    unsafe impl Send for ProcessJob {}
    unsafe impl Sync for ProcessJob {}

    impl ProcessJob {
        /// Puts the process into a new job whose processes all end when it is closed.
        pub(in crate::modules::run) fn for_process(pid: u32) -> Result<Self, String> {
            // SAFETY: plain Win32 calls on handles created here; each is closed on every path.
            unsafe {
                let job = Self(
                    CreateJobObjectW(None, PCWSTR::null())
                        .map_err(|e| format!("CreateJobObject failed: {e}"))?,
                );
                let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
                limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                SetInformationJobObject(
                    job.0,
                    JobObjectExtendedLimitInformation,
                    std::ptr::from_ref(&limits).cast(),
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                )
                .map_err(|e| format!("SetInformationJobObject failed: {e}"))?;
                let process = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, false, pid)
                    .map_err(|e| format!("OpenProcess failed: {e}"))?;
                let assigned = AssignProcessToJobObject(job.0, process);
                let _ = CloseHandle(process);
                assigned.map_err(|e| format!("AssignProcessToJobObject failed: {e}"))?;
                Ok(job)
            }
        }

        /// Ends every process in the job.
        pub(in crate::modules::run) fn terminate(&self) {
            // SAFETY: the handle is open until drop.
            let _ = unsafe { TerminateJobObject(self.0, 1) };
        }
    }

    impl Drop for ProcessJob {
        fn drop(&mut self) {
            // SAFETY: the handle was created by `for_process` and is closed only here.
            let _ = unsafe { CloseHandle(self.0) };
        }
    }
}

#[cfg(not(windows))]
mod imp {
    pub(in crate::modules::run) struct ProcessJob;

    impl ProcessJob {
        pub(in crate::modules::run) fn for_process(_pid: u32) -> Result<Self, String> {
            Ok(Self)
        }

        pub(in crate::modules::run) fn terminate(&self) {}
    }
}

pub(super) use imp::ProcessJob;

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use crate::platform::new_std_command;

    fn alive(pid: u32) -> bool {
        let out = new_std_command("tasklist")
            .args(["/FI", &format!("PID eq {pid}"), "/NH"])
            .output()
            .unwrap();
        String::from_utf8_lossy(&out.stdout).contains(&pid.to_string())
    }

    #[test]
    fn terminating_the_job_ends_the_process_and_what_it_started() {
        // cmd starts a second, separate process that keeps running on its own.
        let mut child = new_std_command("cmd")
            .args([
                "/C",
                "start /B ping -n 60 127.0.0.1 >NUL & ping -n 60 127.0.0.1 >NUL",
            ])
            .spawn()
            .unwrap();
        let job = ProcessJob::for_process(child.id()).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(1500));
        let pings = ping_pids();
        assert!(!pings.is_empty());

        job.terminate();
        child.wait().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(500));
        for pid in pings {
            assert!(!alive(pid), "ping {pid} still runs");
        }
    }

    fn ping_pids() -> Vec<u32> {
        let out = new_std_command("tasklist")
            .args(["/FI", "IMAGENAME eq PING.EXE", "/FO", "CSV", "/NH"])
            .output()
            .unwrap();
        String::from_utf8_lossy(&out.stdout)
            .lines()
            .filter_map(|line| line.split(',').nth(1))
            .filter_map(|pid| pid.trim_matches('"').parse().ok())
            .collect()
    }
}
