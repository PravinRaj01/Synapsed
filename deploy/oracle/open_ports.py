"""Open the web ports (80 and 443) in the Oracle network's security list, keeping what is already there.

Oracle's default list only allows SSH (22). Caddy needs 80 (to get its HTTPS certificate) and 443 (the API itself).
Safe to run twice: rules that exist are left alone.

    python open_ports.py [--vcn vcn-synapsed]
"""

import argparse
import os
import sys

import oci

PORTS = (80, 443)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--vcn", default="vcn-synapsed")
    parser.add_argument("--config", default="~/.oci/config")
    args = parser.parse_args()

    config = oci.config.from_file(os.path.expanduser(args.config))
    network = oci.core.VirtualNetworkClient(config)
    tenancy = config["tenancy"]
    vcn = next((v for v in network.list_vcns(tenancy).data if v.display_name == args.vcn and v.lifecycle_state == "AVAILABLE"), None)
    if vcn is None:
        sys.exit(f"No network called {args.vcn!r}")
    subnet = next((s for s in network.list_subnets(tenancy, vcn_id=vcn.id).data if not s.prohibit_public_ip_on_vnic), None)
    if subnet is None:
        sys.exit("No public subnet")
    security_list = network.get_security_list(subnet.security_list_ids[0]).data

    have = {
        r.tcp_options.destination_port_range.min
        for r in security_list.ingress_security_rules
        if r.protocol == "6" and r.source == "0.0.0.0/0" and r.tcp_options and r.tcp_options.destination_port_range
    }
    rules = list(security_list.ingress_security_rules)
    added = []
    for port in PORTS:
        if port in have:
            continue
        rules.append(
            oci.core.models.IngressSecurityRule(
                protocol="6", source="0.0.0.0/0", description=f"Synapsed web {port}",
                tcp_options=oci.core.models.TcpOptions(destination_port_range=oci.core.models.PortRange(min=port, max=port)),
            )
        )
        added.append(port)
    if not added:
        print("ports 80 and 443 are already open")
        return
    network.update_security_list(security_list.id, oci.core.models.UpdateSecurityListDetails(ingress_security_rules=rules))
    print(f"opened ports {added}; the security list now allows {sorted(have | set(added))} from anywhere")


if __name__ == "__main__":
    main()
