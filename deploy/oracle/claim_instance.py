"""Keep asking Oracle Cloud for a free ARM server until it says yes.

Oracle's free ARM machines (Ampere A1) are often "out of host capacity". Capacity frees up now and then, so this asks
again every minute or so and stops as soon as it gets one. It only ever creates the Always Free shape
(VM.Standard.A1.Flex, the default boot volume), never anything that costs money.

Setup (once): `pip install oci`, an API key in ~/.oci/config (Oracle console: profile, My profile, API keys) and the
public half of your SSH key. Run:

    python claim_instance.py --ssh-public-key ~/.ssh/oracle-synapsed.key.pub

It finds the tenancy, the availability domain, the public subnet and the latest Ubuntu 24.04 ARM image by itself.
Leave it running (the laptop must stay awake); it prints the public IP when it succeeds.
"""

import argparse
import os
import random
import sys
import time
from datetime import datetime

import oci

NAME = "synapsed-api"
SHAPE = "VM.Standard.A1.Flex"
# Biggest first, all within the Always Free allowance (4 cores / 24 GB in total; reported to be 2 / 12 since mid-2026).
SIZES = [(2, 12), (1, 6)]
CAPACITY = "out of host capacity"


def log(message: str) -> None:
    print(f"{datetime.now():%Y-%m-%d %H:%M:%S}  {message}", flush=True)


def lookup(config: dict, vcn_name: str) -> dict:
    tenancy = config["tenancy"]
    identity = oci.identity.IdentityClient(config)
    network = oci.core.VirtualNetworkClient(config)
    compute = oci.core.ComputeClient(config)
    ad = identity.list_availability_domains(tenancy).data[0].name
    vcn = next((v for v in network.list_vcns(tenancy).data if v.display_name == vcn_name and v.lifecycle_state == "AVAILABLE"), None)
    if vcn is None:
        sys.exit(f"No network called {vcn_name!r}. Create it with the VCN wizard (Create VCN with Internet Connectivity) first.")
    subnet = next((s for s in network.list_subnets(tenancy, vcn_id=vcn.id).data if not s.prohibit_public_ip_on_vnic), None)
    if subnet is None:
        sys.exit("The network has no public subnet.")
    images = compute.list_images(
        tenancy, operating_system="Canonical Ubuntu", operating_system_version="24.04", shape=SHAPE, sort_by="TIMECREATED", sort_order="DESC"
    ).data
    if not images:
        sys.exit("No Ubuntu 24.04 ARM image found for this shape.")
    return {"tenancy": tenancy, "ad": ad, "subnet": subnet.id, "image": images[0].id, "compute": compute}


def existing(found: dict):
    for instance in found["compute"].list_instances(found["tenancy"]).data:
        if instance.display_name == NAME and instance.lifecycle_state not in ("TERMINATED", "TERMINATING"):
            return instance
    return None


def public_ip(found: dict, instance) -> str | None:
    compute, network = found["compute"], oci.core.VirtualNetworkClient(found["compute"].base_client.config)
    for attachment in compute.list_vnic_attachments(found["tenancy"], instance_id=instance.id).data:
        if attachment.lifecycle_state == "ATTACHED":
            return network.get_vnic(attachment.vnic_id).data.public_ip
    return None


def attempt(found: dict, ssh_key: str, cores: int, memory: int):
    details = oci.core.models.LaunchInstanceDetails(
        availability_domain=found["ad"],
        compartment_id=found["tenancy"],
        display_name=NAME,
        shape=SHAPE,
        shape_config=oci.core.models.LaunchInstanceShapeConfigDetails(ocpus=cores, memory_in_gbs=memory),
        source_details=oci.core.models.InstanceSourceViaImageDetails(image_id=found["image"]),  # default boot volume size: free
        create_vnic_details=oci.core.models.CreateVnicDetails(subnet_id=found["subnet"], assign_public_ip=True),
        metadata={"ssh_authorized_keys": ssh_key},
    )
    return found["compute"].launch_instance(details).data


def done(found: dict, instance) -> None:
    log(f"GOT IT: {instance.display_name} ({instance.id[:24]}...), waiting for it to start")
    oci.wait_until(found["compute"], found["compute"].get_instance(instance.id), "lifecycle_state", "RUNNING", max_wait_seconds=600)
    ip = public_ip(found, instance)
    log(f"RUNNING. Public IP: {ip}")
    log(f"Log in with:  ssh -i <your private key> ubuntu@{ip}")
    try:
        import winsound

        for _ in range(3):
            winsound.Beep(1200, 400)
    except Exception:
        print("\a", end="")


def stay_awake() -> None:
    """On Windows, ask the PC not to go to sleep while this script runs (undone automatically when it exits)."""
    try:
        import ctypes

        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | 0x00000001)  # ES_CONTINUOUS | ES_SYSTEM_REQUIRED
    except Exception:
        pass


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--ssh-public-key", required=True)
    parser.add_argument("--vcn", default="vcn-synapsed")
    parser.add_argument("--config", default="~/.oci/config")
    parser.add_argument("--interval", type=int, default=75, help="seconds between tries (a little random jitter is added)")
    parser.add_argument("--once", action="store_true", help="try one time and stop")
    args = parser.parse_args()

    stay_awake()
    config = oci.config.from_file(os.path.expanduser(args.config))
    oci.config.validate_config(config)
    ssh_key = open(os.path.expanduser(args.ssh_public_key), encoding="utf-8").read().strip()
    found = lookup(config, args.vcn)

    log(f"asking for {NAME} ({SHAPE}) in {config['region']}; sizes {SIZES}")
    tries, wait = 0, args.interval
    while True:
        already = existing(found)
        if already:
            log(f"{NAME} already exists ({already.lifecycle_state}); nothing to do")
            if already.lifecycle_state == "RUNNING":
                log(f"Public IP: {public_ip(found, already)}")
            return
        # One ask per round, alternating the size: Oracle rate-limits a second ask that follows within a few seconds,
        # and a 429 would only make us wait longer.
        cores, memory = SIZES[tries % len(SIZES)]
        tries += 1
        try:
            instance = attempt(found, ssh_key, cores, memory)
        except oci.exceptions.ServiceError as exc:
            text = (exc.message or "").lower()
            if CAPACITY in text or exc.status == 500:
                log(f"try {tries}: no capacity for {cores} cores / {memory} GB")
                wait = args.interval
            elif exc.status == 429:
                wait = min(wait * 2, 300)
                log(f"try {tries}: Oracle says slow down; waiting {wait}s")
            elif exc.status in (400, 401, 403, 404) or exc.code in ("LimitExceeded", "QuotaExceeded"):
                sys.exit(f"Stopping, Oracle refused the request: {exc.status} {exc.code}: {exc.message}")
            else:
                log(f"try {tries}: {exc.status} {exc.code}: {exc.message}")
        else:
            log(f"accepted: {cores} cores / {memory} GB")
            done(found, instance)
            return
        if args.once:
            log("one try only: stopping")
            return
        time.sleep(wait + random.randint(0, 20))


if __name__ == "__main__":
    main()
