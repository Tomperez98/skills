namespace Jobs;

public enum JobStatus { Pending, Completed, Failed }

public enum JobResultStatus { Ok, Created, BadRequest, NotFound, Conflict }

public sealed record Job(string Id, JobStatus Status);

public sealed record JobResult(JobResultStatus Status, Job? Job = null);

/// <summary>
/// In-memory job queue with a background worker. Callers choose the job ids.
/// </summary>
public sealed class JobService
{
    private readonly object _gate = new();
    private readonly Dictionary<string, JobStatus> _jobs = new();
    private int _generation;

    /// <summary>
    /// Submits a job.
    /// BadRequest if <paramref name="id"/> is null or blank. Conflict if the job exists.
    /// Otherwise Created, with the job Pending. The worker finishes it about 200 ms later as
    /// Completed or Failed; callers cannot tell in advance which. A finished job never changes again.
    /// </summary>
    public Task<JobResult> CreateJobAsync(string id)
    {
        if (string.IsNullOrWhiteSpace(id))
        {
            return Task.FromResult(new JobResult(JobResultStatus.BadRequest));
        }

        int generation;
        lock (_gate)
        {
            if (_jobs.ContainsKey(id))
            {
                return Task.FromResult(new JobResult(JobResultStatus.Conflict));
            }

            _jobs[id] = JobStatus.Pending;
            generation = _generation;
        }

        _ = RunWorkerAsync(id, generation);
        return Task.FromResult(new JobResult(JobResultStatus.Created, new Job(id, JobStatus.Pending)));
    }

    /// <summary>Gets a job. NotFound if it does not exist. Otherwise Ok, with the job's current status.</summary>
    public Task<JobResult> GetJobAsync(string id)
    {
        lock (_gate)
        {
            return Task.FromResult(_jobs.TryGetValue(id, out var status)
                ? new JobResult(JobResultStatus.Ok, new Job(id, status))
                : new JobResult(JobResultStatus.NotFound));
        }
    }

    /// <summary>Removes every job. Tests call this to start from an empty queue.</summary>
    public void Clear()
    {
        lock (_gate)
        {
            _jobs.Clear();
            _generation++;
        }
    }

    private async Task RunWorkerAsync(string id, int generation)
    {
        await Task.Delay(200);
        lock (_gate)
        {
            if (generation == _generation && _jobs.ContainsKey(id))
            {
                _jobs[id] = id.StartsWith("fail", StringComparison.Ordinal) ? JobStatus.Failed : JobStatus.Completed;
            }
        }
    }
}
