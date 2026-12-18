# Reports an SELinux denial to the kernel's audit log, as the message bus does (an AUDIT_USER_AVC
# record), so that the service test can see whether the sensor reads it. Needs CAP_AUDIT_WRITE.
import socket
import struct

AUDIT_USER_AVC = 1107
NLM_F_REQUEST = 1
text = (b"avc:  denied  { send_msg } for msgtype=method_call spid=1 tpid=2 "
        b"scontext=system_u:system_r:test_t:s0 tcontext=system_u:system_r:other_t:s0 "
        b"tclass=dbus permissive=0\0")
with socket.socket(socket.AF_NETLINK, socket.SOCK_RAW, 9) as audit:  # 9: NETLINK_AUDIT
    audit.sendto(struct.pack("=IHHII", 16 + len(text), AUDIT_USER_AVC, NLM_F_REQUEST, 1, 0) + text,
                 (0, 0))
